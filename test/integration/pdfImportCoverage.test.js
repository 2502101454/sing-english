import test from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../src/providers/providerError.js';
import { testServer } from '../helpers/testServer.js';

const tasks = [
  { text: 'The beginning stays in the first task.', speaker: 'Host', timestamp: '00:00' },
  { text: 'The final task stays at the end.', speaker: 'Guest', timestamp: '11:04' },
];

function upload() {
  const form = new FormData();
  form.append('file', new Blob(['%PDF-fixture'], { type: 'application/pdf' }), 'episode.pdf');
  return { method: 'POST', body: form };
}

test('PDF review exposes processed page coverage without creating or persisting a chapter', async t => {
  const { request, services } = await testServer(t, {
    key: 'fake-key',
    providers: { extractPdfLocally: async () => ({
      extractionText: 'The full local transcript.', coverage: { pageCount: 8, processedPages: 8 }, internal: 'not public',
    }) },
  });
  const result = await request('/api/pdf/extract', upload());
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.coverage, { pageCount: 8, processedPages: 8 });
  assert.equal(result.body.extractionText, 'The full local transcript.');
  assert.equal('tasks' in result.body, false);
  assert.equal(result.body.title, 'episode.pdf');
  assert.equal(typeof result.body.importId, 'string');
  assert.equal('internal' in result.body, false);
  assert.equal(services.chapters.list().length, 0);
});

test('partial PDF coverage is rejected even when its task JSON is otherwise valid', async t => {
  const { request, services } = await testServer(t, {
    key: 'fake-key',
    providers: { extractPdfLocally: async () => ({
      extractionText: 'Only the final page.', coverage: { pageCount: 8, processedPages: 1 },
    }) },
  });
  const result = await request('/api/pdf/extract', upload());
  assert.equal(result.status, 502);
  assert.equal('tasks' in result.body, false);
  assert.equal('importId' in result.body, false);
  assert.equal(services.chapters.list().length, 0);
});

test('specific PDF failures show trusted English guidance rather than provider text', async t => {
  let hint = 'pdf_incomplete';
  const key = 'fake-key-do-not-show';
  const { request } = await testServer(t, {
    key,
    providers: { extractPdfLocally: async () => { throw new ProviderError('other', {
      hint, message: `Untrusted model output ${key} and private paths`,
    }); } },
  });
  for (const [name, expected] of [
    ['pdf_incomplete', /No partial task list was accepted/u],
    ['pdf_context_invalid', /recognition context was invalid or too close to the transcript/u],
    ['pdf_truncated', /shortened result/u],
    ['pdf_page_limit', /between 1 and 100 pages/u],
    ['pdf_timeout', /took too long/u],
    ['pdf_render', /could not be prepared/u],
    ['pdf_too_long', /50,000/u],
  ]) {
    hint = name;
    const result = await request('/api/pdf/extract', upload());
    assert.equal(result.status, 502);
    assert.match(result.body.error.message, expected);
    assert.doesNotMatch(JSON.stringify(result.body), /Untrusted|private paths|fake-key-do-not-show/u);
  }
});

test('API authentication guidance takes priority over a PDF parsing hint', async t => {
  const { request } = await testServer(t, {
    key: 'fake-key',
    providers: { extractPdfLocally: async () => { throw new ProviderError('auth', { hint: 'pdf_incomplete' }); } },
  });
  const result = await request('/api/pdf/extract', upload());
  assert.equal(result.status, 502);
  assert.match(result.body.error.message, /API key/u);
});

test('closing a PDF upload request cancels extraction and never creates a chapter', async t => {
  let started, cancelled;
  const began = new Promise(resolve => { started = resolve; });
  const stopped = new Promise(resolve => { cancelled = resolve; });
  const { baseUrl, services } = await testServer(t, {
    key: 'fake-key',
    providers: { extractPdfLocally: async ({ signal }) => {
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
        cancelled();
        reject(new ProviderError('network'));
      }, { once: true }));
    } },
  });
  const controller = new AbortController();
  const pending = fetch(`${baseUrl}/api/pdf/extract`, { ...upload(), signal: controller.signal });
  const rejected = assert.rejects(pending);
  await began;
  controller.abort();
  await rejected;
  await Promise.race([
    stopped,
    new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('PDF extraction was not cancelled')), 2000);
      timer.unref();
    }),
  ]);
  assert.equal(services.chapters.list().length, 0);
});
