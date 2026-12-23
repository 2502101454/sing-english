import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { testServer } from '../helpers/testServer.js';
import { parseTasks } from '../../src/core/taskParser.js';

const extracted = {
  title: 'episode.pdf',
  tasks: [
    { text: 'Connection matters more than perfection. Take a breath and try again.', speaker: 'Lindsay', timestamp: '00:18' },
    { text: 'I would like to talk about travel. What about you?', speaker: 'Michelle', timestamp: '00:42' },
  ],
};
const extractionText = extracted.tasks.map(task => `[${task.timestamp}] ${task.speaker}: ${task.text}`).join('\n\n');
const recognitionContext = 'Topic: informal travel conversations.';
function pdfForm() {
  const form = new FormData();
  form.append('file', new Blob(['%PDF-test-only'], { type: 'application/pdf' }), 'episode.pdf');
  return form;
}
function fakeProviders(overrides = {}) {
  return {
    extractPdfLocally: async () => ({ extractionText, coverage: { pageCount: 1, processedPages: 1 } }),
    structurePdfText: async () => ({ tasks: structuredClone(extracted.tasks), recognitionContext }),
    structureText: async ({ sourceText }) => ({ tasks: parseTasks(sourceText), recognitionContext }),
    generateBrief: async () => ({ rawText: JSON.stringify({ summary: 'A casual conversation about travel.', keywords: ['Lindsay', 'Michelle'] }) }),
    ...overrides,
  };
}
async function reviewPdf(env) {
  const local = await env.request('/api/pdf/extract', { method: 'POST', body: pdfForm() });
  assert.equal(local.status, 200);
  const structured = await env.request('/api/pdf/structure', env.json('POST', {
    importId: local.body.importId, extractionText: local.body.extractionText,
  }));
  assert.equal(structured.status, 200);
  return structured.body;
}

 test('both input modes produce reviewed paragraph tasks; PDF requires local upload and each review is single-use', async t => {
  let calls = 0;
  const env = await testServer(t, { autoTranscribe: true, key: 'fake-local-test-key', providers: fakeProviders({ structureText: async ({ sourceText }) => {
    calls++; return { tasks: parseTasks(sourceText), recognitionContext };
  } }) });
  const { request, json, services, dataDir } = env;
  const rejected = await request('/api/chapters', json('POST', { inputMode: 'pdf', ...extracted }));
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, 'PDF_IMPORT_REQUIRED');
  const local = await request('/api/pdf/extract', { method: 'POST', body: pdfForm() });
  assert.equal(local.status, 200);
  assert.equal(local.body.title, 'episode.pdf');
  assert.equal(local.body.extractionText, extractionText);
  assert.equal('tasks' in local.body, false);
  assert.equal(calls, 0, 'upload is local and cannot trigger the LLM');
  const premature = await request('/api/chapters', json('POST', { inputMode: 'pdf', importId: local.body.importId, ...extracted, extractionText, recognitionContext }));
  assert.equal(premature.status, 409);
  const review = await request('/api/pdf/structure', json('POST', { importId: local.body.importId, extractionText }));
  assert.equal(review.status, 200);
  assert.deepEqual(review.body.tasks, extracted.tasks);
  assert.equal(calls, 1);
  assert.equal(services.chapters.list().length, 0);
  assert.deepEqual(await readdir(`${dataDir}/recordings`), []);
  const base = { inputMode: 'pdf', importId: review.body.importId, extractionText, recognitionContext, tasks: extracted.tasks };
  assert.equal((await request('/api/chapters', json('POST', { ...base, title: '' }))).status, 400);
  const corrected = structuredClone(extracted.tasks);
  corrected[0].text += ' You can start now.';
  const created = await request('/api/chapters', json('POST', { ...base, title: 'Reviewed title', tasks: corrected }));
  assert.equal(created.status, 201);
  assert.equal(created.body.chapter.inputMode, 'pdf');
  assert.equal(created.body.items.length, 2);
  assert.equal(created.body.items[0].speaker, 'Lindsay');
  assert.equal(created.body.items[0].timestamp, '00:18');
  assert.equal(created.body.items[0].compareText, corrected[0].text);
  assert.equal(created.body.chapter.recognitionContext, recognitionContext);
  assert.equal((await request('/api/chapters', json('POST', { ...base, title: 'Duplicate' }))).status, 409);
  const customText = 'I have two sentences. They stay together.\n\nA second paragraph. Another sentence.';
  const customReview = await request('/api/text/structure', json('POST', { inputMode: 'custom', sourceText: customText }));
  assert.equal(customReview.status, 200);
  const custom = await request('/api/chapters', json('POST', { ...customReview.body, title: 'My own text' }));
  assert.equal(custom.status, 201);
  assert.equal(custom.body.items.length, 2);
  const singleReview = await request('/api/text/structure', json('POST', { inputMode: 'custom', sourceText: 'First sentence. Second sentence? Third sentence!' }));
  assert.equal(singleReview.status, 200);
  const unsegmented = await request('/api/chapters', json('POST', { ...singleReview.body, title: 'One paragraph' }));
  assert.equal(unsegmented.body.items.length, 1);
  await services.awaitIdle();
});

test('PDF and custom task audio share the same independent ASR path with only saved background', async t => {
  const calls = [];
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-local-test-key', providers: fakeProviders({ transcribe: async args => { calls.push(args); return { text: extracted.tasks[0].text }; } }),
  });
  const review = await reviewPdf(env);
  const pdf = await env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', ...extracted, ...review }));
  const customReview = await env.request('/api/text/structure', env.json('POST', {
    inputMode: 'custom', sourceText: `[00:18] Lindsay: ${extracted.tasks[0].text}`,
  }));
  assert.equal(customReview.status, 200);
  const custom = await env.request('/api/chapters', env.json('POST', { ...customReview.body, title: 'Custom labels' }));
  for (const created of [pdf, custom]) {
    assert.equal(created.status, 201);
    await env.services.awaitIdle();
    const chapterId = created.body.chapter.id, item = created.body.items[0];
    const saved = await env.request(`/api/chapters/${chapterId}/recordings?kind=item&itemId=${item.id}&durationMs=2000`, {
      method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: 'fake-audio',
    });
    assert.equal(saved.status, 201);
    await env.services.awaitIdle();
    assert.equal(env.services.chapters.get(chapterId).items[0].passed, true);
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].brief, { summary: recognitionContext, keywords: [] });
  assert.deepEqual(calls[1].brief, { summary: recognitionContext, keywords: [] });
  for (const call of calls) {
    assert.deepEqual(Object.keys(call).sort(), ['audio', 'brief', 'mimeType', 'settings']);
    for (const key of ['script', 'tasks', 'text', 'speaker', 'timestamp', 'history', 'previousResponseId']) assert.equal(key in call, false);
  }
});

test('invalid structured payloads are rejected before review exposure or chapter creation', async t => {
  let output;
  const env = await testServer(t, { autoTranscribe: true, key: 'fake-local-test-key', providers: fakeProviders({ structureText: async () => output }) });
  const local = await env.request('/api/pdf/extract', { method: 'POST', body: pdfForm() });
  for (const value of [
    { tasks: [], recognitionContext },
    { tasks: extracted.tasks },
    { tasks: extracted.tasks, recognitionContext: extracted.tasks[0].text },
    { text: 'An old extraction result.', recognitionContext },
    { tasks: [{ text: '', speaker: 'Host', timestamp: '00:18' }], recognitionContext },
    { tasks: [{ text: 'Hello.', speaker: 123, timestamp: '' }], recognitionContext },
  ]) {
    output = value;
    const result = await env.request('/api/pdf/structure', env.json('POST', { importId: local.body.importId, extractionText }));
    assert.equal(result.status, 502);
    assert.equal('importId' in result.body, false);
    assert.equal('tasks' in result.body, false);
  }
  assert.equal(env.services.chapters.list().length, 0);
});

test('PDF source tokens are bounded and review tokens cannot create parallel duplicate chapters', async t => {
  const env = await testServer(t, { autoTranscribe: true, key: 'fake-local-test-key', providers: fakeProviders() });
  let first, latest;
  for (let index = 0; index < 33; index++) {
    const result = await env.request('/api/pdf/extract', { method: 'POST', body: pdfForm() });
    assert.equal(result.status, 200); first ??= result.body.importId; latest = result.body.importId;
  }
  const expired = await env.request('/api/pdf/structure', env.json('POST', { importId: first, extractionText }));
  assert.equal(expired.status, 409);
  const review = await env.request('/api/pdf/structure', env.json('POST', { importId: latest, extractionText }));
  assert.equal(review.status, 200);
  const results = await Promise.all([0, 1].map(() => env.request('/api/chapters', env.json('POST', { inputMode: 'pdf', ...extracted, ...review.body }))));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(env.services.chapters.list().length, 1);
});
