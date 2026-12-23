import test from 'node:test';
import assert from 'node:assert/strict';
import { access, lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openPdfPages } from '../../src/providers/pdfPages.js';
import { ProviderError } from '../../src/providers/providerError.js';

const pdf = Buffer.from('%PDF-1.4\n% Local renderer fixture\n');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7goAAAAASUVORK5CYII=', 'base64');
const missing = file => assert.rejects(access(file), { code: 'ENOENT' });
function assertHint(hint) {
  return error => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.hint, hint);
    assert.doesNotMatch(error.message, /private-input|secret-key|raw renderer stderr/u);
    return true;
  };
}

function renderer({ pages = 2, infoError, renderError, ocrError, ocrText = 'Lindsay:\n(00:00)\nHello.\n', image = png } = {}) {
  const calls = [];
  let directory;
  const run = async (name, args, options) => {
    calls.push({ name, args, options });
    assert.equal(options.env.LC_ALL, 'C');
    assert.ok(options.timeout > 0 && options.timeout <= 30_000);
    assert.ok(options.maxBuffer <= 128 * 1024);
    assert.equal(options.killSignal, 'SIGKILL');
    assert.ok(options.signal instanceof AbortSignal);
    if (name === 'pdfinfo') {
      directory = path.dirname(args[0]);
      assert.equal((await lstat(directory)).mode & 0o777, 0o700);
      assert.equal((await lstat(args[0])).mode & 0o777, 0o600);
      assert.deepEqual(await readFile(args[0]), pdf);
      if (infoError) throw infoError;
      return { stdout: `Title: A private-input title\nPages: ${pages}\n` };
    }
    if (name === 'pdftoppm') {
      if (renderError) throw renderError;
      await writeFile(`${args.at(-1)}.png`, image);
      return { stdout: '' };
    }
    assert.equal(name, 'tesseract');
    assert.deepEqual(args.slice(1), ['stdout', '-l', 'eng', '--psm', '6']);
    assert.equal(path.dirname(args[0]), directory);
    assert.deepEqual(await readFile(args[0]), image);
    if (ocrError) throw ocrError;
    return { stdout: ocrText };
  };
  return { run, calls, directory: () => directory };
}

test('PDF pages are visually rendered in requested order with private temporary files and bounded output', async () => {
  const fake = renderer();
  const document = await openPdfPages({ pdf }, { run: fake.run });
  try {
    assert.equal(document.pageCount, 2);
    const second = await document.renderPage(2);
    const first = await document.renderPage(1);
    assert.deepEqual(second, {
      pageNumber: 2, image: png, mimeType: 'image/png', ocrText: 'Lindsay:\n(00:00)\nHello.\n',
    });
    assert.equal(first.pageNumber, 1);
    assert.deepEqual(await readdir(fake.directory()), ['source.pdf']);
    const renders = fake.calls.filter(call => call.name === 'pdftoppm');
    assert.deepEqual(renders.map(call => call.args[call.args.indexOf('-f') + 1]), ['2', '1']);
    assert.ok(renders.every(call => call.args.includes('-singlefile') && call.args.includes('-png')));
    assert.ok(renders.every(call => call.args[call.args.indexOf('-scale-to') + 1] === '2000'));
    assert.notEqual(renders[0].args.at(-1), renders[1].args.at(-1));
    assert.deepEqual(fake.calls.map(call => call.name), [
      'pdfinfo', 'pdftoppm', 'tesseract', 'pdftoppm', 'tesseract',
    ]);
    const ocrCalls = fake.calls.filter(call => call.name === 'tesseract');
    assert.deepEqual(ocrCalls.map(call => call.args[0]), renders.map(call => `${call.args.at(-1)}.png`));
    assert.ok(ocrCalls.every(call => call.options.timeout === 30_000));
  } finally {
    await document.close();
  }
  await document.close();
  await missing(fake.directory());
});

test('invalid PDF signatures, non-buffers, excessive size and pre-aborted requests never start local tools', async () => {
  let calls = 0;
  const run = async () => { calls++; throw new Error('must not run'); };
  for (const value of [undefined, 'not a buffer', Buffer.from('plain text'), Buffer.alloc(32 * 1024 * 1024 + 1)]) {
    await assert.rejects(openPdfPages({ pdf: value }, { run }), assertHint('pdf_invalid'));
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(openPdfPages({ pdf, signal: controller.signal }, { run }), assertHint('pdf_timeout'));
  assert.equal(calls, 0);
});

test('page limits are enforced from real metadata before any page is rendered and rejected documents are removed', async () => {
  for (const pages of [0, 101]) {
    const fake = renderer({ pages });
    await assert.rejects(openPdfPages({ pdf }, { run: fake.run }), assertHint('pdf_page_limit'));
    assert.deepEqual(fake.calls.map(call => call.name), ['pdfinfo']);
    await missing(fake.directory());
  }
  const fake = renderer({ pages: 100 });
  const document = await openPdfPages({ pdf }, { run: fake.run });
  assert.equal(document.pageCount, 100);
  await document.close();
});

test('broken metadata and renderer failures expose only safe errors and preserve cleanup', async () => {
  const invalid = renderer({ infoError: new Error('raw renderer stderr: private-input secret-key') });
  await assert.rejects(openPdfPages({ pdf }, { run: invalid.run }), assertHint('pdf_invalid'));
  await missing(invalid.directory());
  const fake = renderer({ renderError: new Error('raw renderer stderr: private-input secret-key') });
  const document = await openPdfPages({ pdf }, { run: fake.run });
  try {
    await assert.rejects(document.renderPage(1), assertHint('pdf_render'));
    assert.deepEqual(await readdir(fake.directory()), ['source.pdf']);
  } finally {
    await document.close();
  }
  await missing(fake.directory());
});

test('malformed or spoofed page counts are rejected without falling back to one page', async () => {
  for (const metadata of [
    'Title: private-input\nPages: not available\n',
    'Title: private-input\nPages: 1\nAuthor: someone\nPages: 8\n',
  ]) {
    const fake = renderer();
    await assert.rejects(openPdfPages({ pdf }, { run: async (...args) => {
      await fake.run(...args);
      return { stdout: metadata };
    } }), assertHint('pdf_invalid'));
    await missing(fake.directory());
  }
});

test('missing rendering tools, timeouts and aborts are classified without leaking process details', async () => {
  for (const [error, hint] of [
    [Object.assign(new Error('private-input'), { code: 'ENOENT' }), 'pdf_render'],
    [Object.assign(new Error('raw renderer stderr'), { killed: true }), 'pdf_timeout'],
    [Object.assign(new Error('secret-key'), { name: 'AbortError' }), 'pdf_timeout'],
  ]) {
    const fake = renderer({ infoError: error });
    await assert.rejects(openPdfPages({ pdf }, { run: fake.run }), assertHint(hint));
    await missing(fake.directory());
  }
});

test('invalid page numbers and requests after close never invoke the renderer', async () => {
  const fake = renderer();
  const document = await openPdfPages({ pdf }, { run: fake.run });
  for (const page of [0, 3, 1.5, '1']) await assert.rejects(document.renderPage(page), assertHint('pdf_render'));
  assert.equal(fake.calls.length, 1);
  await document.close();
  await assert.rejects(document.renderPage(1), assertHint('pdf_timeout'));
  assert.equal(fake.calls.length, 1);
});

test('a renderer cannot return non-PNG or excessive image data', async () => {
  const oversizedDimensions = Buffer.from(png);
  oversizedDimensions.writeUInt32BE(2001, 16);
  for (const image of [Buffer.from('not a PNG'), Buffer.alloc(20 * 1024 * 1024 + 1), oversizedDimensions]) {
    const fake = renderer({ image });
    const document = await openPdfPages({ pdf }, { run: fake.run });
    try {
      await assert.rejects(document.renderPage(1), assertHint('pdf_render'));
      assert.deepEqual(await readdir(fake.directory()), ['source.pdf']);
    } finally {
      await document.close();
    }
  }
});

test('OCR failures and excessive output expose safe errors and remove the page image', async () => {
  for (const [settings, hint] of [
    [{ ocrError: new Error('raw renderer stderr private-input secret-key') }, 'pdf_render'],
    [{ ocrError: Object.assign(new Error('private-input'), { code: 'ENOENT' }) }, 'pdf_render'],
    [{ ocrError: Object.assign(new Error('raw renderer stderr'), { killed: true }) }, 'pdf_timeout'],
    [{ ocrError: Object.assign(new Error('secret-key'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }) }, 'pdf_render'],
    [{ ocrText: 'x'.repeat(128 * 1024 + 1) }, 'pdf_render'],
  ]) {
    const fake = renderer(settings);
    const document = await openPdfPages({ pdf }, { run: fake.run });
    try {
      await assert.rejects(document.renderPage(1), assertHint(hint));
      assert.deepEqual(fake.calls.map(call => call.name), ['pdfinfo', 'pdftoppm', 'tesseract']);
      assert.deepEqual(await readdir(fake.directory()), ['source.pdf']);
    } finally {
      await document.close();
    }
    await missing(fake.directory());
  }
});

test('blank OCR output is preserved so the caller can handle pages without spoken text', async () => {
  const fake = renderer({ ocrText: '' });
  const document = await openPdfPages({ pdf }, { run: fake.run });
  try {
    const page = await document.renderPage(1);
    assert.equal(page.ocrText, '');
    assert.deepEqual(page.image, png);
  } finally {
    await document.close();
  }
});

test('concurrent page requests do not start unbounded parallel rendering processes', async () => {
  const fake = renderer();
  let active = 0;
  let maximum = 0;
  const document = await openPdfPages({ pdf }, {
    run: async (name, args, options) => {
      if (name === 'pdfinfo') return fake.run(name, args, options);
      active++;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setImmediate(resolve));
      try {
        return await fake.run(name, args, options);
      } finally {
        active--;
      }
    },
  });
  try {
    const images = await Promise.all([document.renderPage(1), document.renderPage(2)]);
    assert.deepEqual(images.map(result => result.pageNumber), [1, 2]);
    assert.equal(maximum, 1);
  } finally {
    await document.close();
  }
});

test('cancellation interrupts active renders and close waits before deleting the workspace', async () => {
  const controller = new AbortController();
  const fake = renderer();
  let begin;
  const started = new Promise(resolve => { begin = resolve; });
  const document = await openPdfPages({ pdf, signal: controller.signal }, {
    run: async (name, args, options) => {
      if (name === 'pdfinfo') return fake.run(name, args, options);
      begin();
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('raw renderer stderr private-input'), { name: 'AbortError' }));
        }, { once: true });
      });
    },
  });
  const pending = document.renderPage(1);
  const rejected = assert.rejects(pending, assertHint('pdf_timeout'));
  await started;
  controller.abort();
  await rejected;
  await document.close();
  await missing(fake.directory());
});

test('cancellation interrupts active OCR and close cleans up its image and source', async () => {
  const fake = renderer();
  let begin;
  let imagePath;
  const started = new Promise(resolve => { begin = resolve; });
  const document = await openPdfPages({ pdf }, {
    run: async (name, args, options) => {
      if (name !== 'tesseract') return fake.run(name, args, options);
      imagePath = args[0];
      await access(imagePath);
      begin();
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('raw renderer stderr private-input'), { name: 'AbortError' }));
        }, { once: true });
      });
    },
  });
  const pending = document.renderPage(1);
  const rejected = assert.rejects(pending, assertHint('pdf_timeout'));
  await started;
  await document.close();
  await rejected;
  await missing(imagePath);
  await missing(fake.directory());
});
