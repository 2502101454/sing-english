import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer } from '../helpers/testServer.js';
import { ProviderError } from '../../src/providers/providerError.js';

const original = 'Host:\n(00:00)\nThe original paragraph stays complete.';
const edited = 'Guest:\n(00:19)\nThe reviewed paragraph has corrected wording.';
const context = 'Topic: social conversation. Key terms: paragraph.';
const originalTask = { text: 'The original paragraph stays complete.', speaker: 'Host', timestamp: '00:00' };
const editedTask = { text: 'The reviewed paragraph has corrected wording.', speaker: 'Guest', timestamp: '00:19' };
function upload() {
  const form = new FormData();
  form.append('file', new Blob(['%PDF-fixture'], { type: 'application/pdf' }), 'Episode 12.pdf');
  return { method: 'POST', body: form };
}
const localProvider = async () => ({ extractionText: original, coverage: { pageCount: 2, processedPages: 2 } });

test('upload works offline and explicit Send alone needs the configured key', async t => {
  let generated = 0;
  const env = await testServer(t, { providers: {
    extractPdfLocally: localProvider,
    structurePdfText: async () => { generated++; return { tasks: [originalTask], recognitionContext: context }; },
  } });
  const local = await env.request('/api/pdf/extract', upload());
  assert.equal(local.status, 200);
  assert.equal(local.body.title, 'Episode 12.pdf');
  assert.equal(local.body.extractionText, original);
  assert.equal('tasks' in local.body, false);
  assert.equal(generated, 0);
  const send = await env.request('/api/pdf/structure', env.json('POST', { importId: local.body.importId, extractionText: edited }));
  assert.equal(send.status, 409);
  assert.equal(send.body.error.code, 'API_KEY_MISSING');
  assert.equal(generated, 0);
  assert.equal(env.services.chapters.list().length, 0);
});

test('Send uses edited text, creates a fresh proof, and creation saves generated context without a second LLM job', async t => {
  const calls = [];
  let automaticBriefCalls = 0;
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: localProvider,
    structurePdfText: async args => { calls.push(args); return { tasks: [editedTask], recognitionContext: context }; },
    generateBrief: async () => { automaticBriefCalls++; throw new Error('The PDF already has generated context'); },
  } });
  const local = await env.request('/api/pdf/extract', upload());
  assert.equal(calls.length, 0);
  const structured = await env.request('/api/pdf/structure', env.json('POST', { importId: local.body.importId, extractionText: edited }));
  assert.equal(structured.status, 200);
  assert.notEqual(structured.body.importId, local.body.importId);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].extractionText, edited);
  assert.equal(calls[0].filename, 'Episode 12.pdf');
  assert.equal('pdf' in calls[0], false);
  const create = await env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', ...structured.body, title: 'My edited chapter title' }));
  assert.equal(create.status, 201);
  assert.equal(create.body.chapter.title, 'My edited chapter title');
  assert.equal(create.body.chapter.recognitionContext, context);
  assert.equal(create.body.chapter.briefStatus, 'done');
  await env.services.awaitIdle();
  assert.equal(automaticBriefCalls, 0);
});

test('editing extracted text after Send invalidates the review proof until a new Send succeeds', async t => {
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: localProvider,
    structurePdfText: async ({ extractionText }) => ({ tasks: [extractionText === edited ? editedTask : originalTask], recognitionContext: context }),
  } });
  const local = await env.request('/api/pdf/extract', upload());
  const first = await env.request('/api/pdf/structure', env.json('POST', { importId: local.body.importId, extractionText: original }));
  const stale = await env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', ...first.body, extractionText: edited }));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'PDF_REVIEW_REQUIRED');
  assert.equal(env.services.chapters.list().length, 0);
  const latest = await env.request('/api/pdf/structure', env.json('POST', { importId: local.body.importId, extractionText: edited }));
  assert.equal(latest.status, 200);
  assert.notEqual(latest.body.importId, first.body.importId);
  const created = await env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', ...latest.body }));
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.items.map(item => item.displayText), [editedTask.text]);
});

test('failed Send preserves local source proof, blocks missing reviews and permits retry without OCR', async t => {
  let localCalls = 0, attempts = 0;
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: async () => { localCalls++; return localProvider(); },
    structurePdfText: async () => { if (++attempts === 1) throw new ProviderError('network'); return { tasks: [originalTask], recognitionContext: context }; },
  } });
  const local = await env.request('/api/pdf/extract', upload());
  const body = { importId: local.body.importId, extractionText: original };
  assert.equal((await env.request('/api/pdf/structure', env.json('POST', body))).status, 502);
  const premature = await env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', title: 'Premature', ...body, tasks: [originalTask], recognitionContext: context }));
  assert.equal(premature.status, 409);
  assert.equal((await env.request('/api/pdf/structure', env.json('POST', body))).status, 200);
  assert.equal(localCalls, 1);
  assert.equal(attempts, 2);
});

test('unsafe generated context has specific English guidance and permits explicit Send retry without OCR', async t => {
  let localCalls = 0, attempts = 0;
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: async () => { localCalls++; return localProvider(); },
    structurePdfText: async () => ({
      tasks: [originalTask],
      recognitionContext: ++attempts === 1 ? originalTask.text : context,
    }),
  } });
  const local = await env.request('/api/pdf/extract', upload());
  const body = { importId: local.body.importId, extractionText: original };
  const failed = await env.request('/api/pdf/structure', env.json('POST', body));
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.hint, 'pdf_context_invalid');
  assert.match(failed.body.error.message, /recognition context was invalid or too close to the transcript/u);
  assert.match(failed.body.error.message, /Click Send to try again/u);
  assert.doesNotMatch(failed.body.error.message, /PDF could not be read/u);
  assert.equal('importId' in failed.body, false);
  assert.equal(attempts, 1, 'a failed context must not trigger an automatic generation retry');
  assert.equal(env.services.chapters.list().length, 0);
  const retried = await env.request('/api/pdf/structure', env.json('POST', body));
  assert.equal(retried.status, 200);
  assert.equal(retried.body.recognitionContext, context);
  assert.equal(localCalls, 1);
  assert.equal(attempts, 2);
});

test('parallel Send for the same PDF is rejected before another paid provider request', async t => {
  let resolve, started;
  const began = new Promise(done => { started = done; });
  let calls = 0;
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: localProvider,
    structurePdfText: async () => { calls++; started(); return new Promise(done => { resolve = done; }); },
  } });
  const local = await env.request('/api/pdf/extract', upload());
  const body = { importId: local.body.importId, extractionText: original };
  const first = env.request('/api/pdf/structure', env.json('POST', body));
  await began;
  const duplicate = await env.request('/api/pdf/structure', env.json('POST', body));
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'BUSY');
  assert.equal(calls, 1);
  resolve({ tasks: [originalTask], recognitionContext: context });
  assert.equal((await first).status, 200);
});

test('disconnecting Send cancels generation, releases its busy state and retains the extraction proof', async t => {
  let started, cancelled;
  const began = new Promise(done => { started = done; });
  const stopped = new Promise(done => { cancelled = done; });
  let calls = 0;
  const env = await testServer(t, { key: 'fake-local-key', providers: {
    extractPdfLocally: localProvider,
    structurePdfText: async ({ signal }) => {
      if (++calls > 1) return { tasks: [originalTask], recognitionContext: context };
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { cancelled(); reject(new ProviderError('network')); }, { once: true }));
    },
  } });
  const local = await env.request('/api/pdf/extract', upload());
  const body = { importId: local.body.importId, extractionText: original };
  const controller = new AbortController();
  const pending = fetch(`${env.baseUrl}/api/pdf/structure`, { ...env.json('POST', body), signal: controller.signal });
  const rejected = assert.rejects(pending);
  await began; controller.abort(); await rejected; await stopped;
  const retry = await env.request('/api/pdf/structure', env.json('POST', body));
  assert.equal(retry.status, 200);
});
