import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_PDF_BYTES } from '../core/validation.js';
import { ProviderError } from './providerError.js';

const executeFile = promisify(execFile);
const MAX_PAGES = 100;
const MAX_EDGE_PIXELS = 2000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const COMMAND_OUTPUT_BYTES = 128 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function pdfError(hint) {
  const messages = {
    pdf_invalid: 'The PDF could not be read. Upload a valid PDF file, then try again.',
    pdf_page_limit: 'PDF files must contain between 1 and 100 pages.',
    pdf_render: 'The PDF page could not be read. Try uploading the PDF again.',
    pdf_timeout: 'PDF processing was cancelled or timed out. Try uploading the PDF again.',
  };
  return new ProviderError('other', { hint, message: messages[hint] });
}

function commandFailure(error, fallback, signal) {
  if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return pdfError(fallback);
  if (signal.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError'
    || error?.code === 'ETIMEDOUT' || error?.killed) return pdfError('pdf_timeout');
  return pdfError(error?.code === 'ENOENT' ? 'pdf_render' : fallback);
}

/**
 * Render and OCR the visual PDF pages instead of trusting an absent or broken
 * Unicode text map. Temporary files never contain API credentials or original paths.
 * Call close() in a finally block, including when a provider request fails.
 */
export async function openPdfPages({ pdf, signal } = {}, { run = executeFile } = {}) {
  if (!Buffer.isBuffer(pdf) || pdf.length > MAX_PDF_BYTES
    || !/^%PDF-[12]\.\d(?:\s|$)/u.test(pdf.subarray(0, 12).toString('latin1'))) {
    throw pdfError('pdf_invalid');
  }
  if (signal?.aborted) throw pdfError('pdf_timeout');

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  // Check again after registering, so an abort cannot fall between the checks.
  if (signal?.aborted) controller.abort();
  let directory;
  let closed = false;
  let closing;
  let renderQueue = Promise.resolve();
  const operations = new Set();

  function assertOpen() {
    if (controller.signal.aborted) throw pdfError('pdf_timeout');
    if (closed) throw pdfError('pdf_render');
  }

  async function command(name, args, timeout, hint) {
    assertOpen();
    try {
      const result = await run(name, args, {
        signal: controller.signal,
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: COMMAND_OUTPUT_BYTES,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      });
      assertOpen();
      return result;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw commandFailure(error, hint, controller.signal);
    }
  }

  async function close() {
    if (closing) return closing;
    closed = true;
    controller.abort();
    signal?.removeEventListener('abort', onAbort);
    closing = (async () => {
      await Promise.allSettled([...operations]);
      try {
        if (directory) await rm(directory, { recursive: true, force: true });
      } catch {
        throw pdfError('pdf_render');
      }
    })();
    return closing;
  }

  let pageCount;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), 'sing-english-pdf-'));
    assertOpen();
    const source = path.join(directory, 'source.pdf');
    await writeFile(source, pdf, { flag: 'wx', mode: 0o600, signal: controller.signal });
    const { stdout } = await command('pdfinfo', [source], 15_000, 'pdf_invalid');
    const counts = [...String(stdout).matchAll(/^Pages:[ \t]+(\d+)[ \t]*\r?$/gmu)];
    // A title/author containing newlines must not spoof a second page-count
    // line and silently reduce the number of pages sent for extraction.
    if (counts.length !== 1 || !Number.isSafeInteger(Number(counts[0][1]))) throw pdfError('pdf_invalid');
    pageCount = Number(counts[0][1]);
    if (pageCount < 1 || pageCount > MAX_PAGES) throw pdfError('pdf_page_limit');
  } catch (error) {
    const failure = error instanceof ProviderError ? error : commandFailure(error, 'pdf_invalid', controller.signal);
    await close();
    throw failure;
  }

  async function renderPage(pageNumber) {
    assertOpen();
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) {
      throw pdfError('pdf_render');
    }
    const imagePath = path.join(directory, `page-${pageNumber}-${randomUUID()}.png`);
    // One page's local tools at a time bounds decoding and OCR memory even if
    // a caller schedules a whole document's pages concurrently.
    const operation = renderQueue.then(async () => {
      try {
        assertOpen();
        await command('pdftoppm', [
          '-f', String(pageNumber), '-l', String(pageNumber),
          '-singlefile', '-scale-to', String(MAX_EDGE_PIXELS), '-png',
          path.join(directory, 'source.pdf'), imagePath.slice(0, -4),
        ], 30_000, 'pdf_render');
        const stat = await lstat(imagePath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 33
          || stat.size > MAX_IMAGE_BYTES) throw pdfError('pdf_render');
        // Read a bounded number of bytes even if a tool unexpectedly changes
        // the output after the initial size check.
        const imageFile = await open(imagePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        let image;
        try {
          image = Buffer.allocUnsafe(stat.size + 1);
          let length = 0;
          while (length < image.length) {
            const { bytesRead } = await imageFile.read(image, length, image.length - length, length);
            if (!bytesRead) break;
            length += bytesRead;
          }
          if (length !== stat.size) throw pdfError('pdf_render');
          image = image.subarray(0, length);
        } finally {
          await imageFile.close();
        }
        assertOpen();
        if (!image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
          || image.readUInt32BE(8) !== 13 || image.toString('ascii', 12, 16) !== 'IHDR'
          || !image.readUInt32BE(16) || !image.readUInt32BE(20)
          || image.readUInt32BE(16) > MAX_EDGE_PIXELS || image.readUInt32BE(20) > MAX_EDGE_PIXELS) {
          throw pdfError('pdf_render');
        }
        const { stdout: ocrText } = await command('tesseract', [
          imagePath, 'stdout', '-l', 'eng', '--psm', '6',
        ], 30_000, 'pdf_render');
        if (typeof ocrText !== 'string' || Buffer.byteLength(ocrText, 'utf8') > COMMAND_OUTPUT_BYTES) {
          throw pdfError('pdf_render');
        }
        return { pageNumber, image, mimeType: 'image/png', ocrText };
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw commandFailure(error, 'pdf_render', controller.signal);
      } finally {
        try {
          await rm(imagePath, { force: true });
        } catch {
          throw pdfError('pdf_render');
        }
      }
    });
    renderQueue = operation.catch(() => {});
    operations.add(operation);
    try {
      return await operation;
    } finally {
      operations.delete(operation);
    }
  }

  return { pageCount, renderPage, close };
}
