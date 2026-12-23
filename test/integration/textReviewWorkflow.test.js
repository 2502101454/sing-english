import test from 'node:test';
import assert from 'node:assert/strict';
import { testServer } from '../helpers/testServer.js';
import { parseTasks } from '../../src/core/taskParser.js';
import { ProviderError } from '../../src/providers/providerError.js';

const sourceText = 'Host: (00:18)\nOne complete paragraph. Several sentences stay here.\n\nGuest: (00:42)\nAnother original paragraph.';
const recognitionContext = 'Topic: social interaction.';
const output = text => ({ tasks: parseTasks(text), recognitionContext });
const upload = () => {
  const form = new FormData();
  form.append('file', new Blob(['%PDF-fixture'], { type: 'application/pdf' }), 'Shared episode.pdf');
  return { method: 'POST', body: form };
};
const providers = () => ({
  extractPdfLocally: async () => ({ extractionText: sourceText, coverage: { pageCount: 2, processedPages: 2 } }),
  structureText: async ({ sourceText: text }) => output(text),
});
const send = (env, text = sourceText, extra = {}) => env.request('/api/text/structure',
  env.json('POST', { inputMode: 'custom', sourceText: text, ...extra }));
const create = (env, reviewed, extra = {}) => env.request('/api/chapters',
  env.json('POST', { ...reviewed, title: 'Reviewed chapter', ...extra }));

test('both modes use one explicit Send endpoint and neither upload nor creation adds an LLM request', async t => {
  const calls = [];
  let briefs = 0;
  const env = await testServer(t, { key: 'fake-shared-key', providers: {
    ...providers(),
    structureText: async args => { calls.push(args); return output(args.sourceText); },
    generateBrief: async () => { briefs++; throw new Error('Reviewed context must be reused'); },
  } });
  const direct = await env.request('/api/chapters', env.json('POST', { title: 'Unreviewed', script: sourceText }));
  assert.equal(direct.status, 409);
  assert.equal(direct.body.error.code, 'TEXT_IMPORT_REQUIRED');
  const local = await env.request('/api/pdf/extract', upload());
  assert.equal(local.status, 200);
  assert.equal(calls.length, 0);
  const pdf = await env.request('/api/text/structure', env.json('POST', {
    inputMode: 'pdf', sourceText, importId: local.body.importId,
  }));
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.title, 'Shared episode.pdf');
  assert.equal(pdf.body.extractionText, sourceText);
  assert.deepEqual(pdf.body.coverage, { pageCount: 2, processedPages: 2 });
  const custom = await send(env);
  assert.equal(custom.status, 200);
  assert.equal(custom.body.sourceText, sourceText);
  assert.equal(custom.body.inputMode, 'custom');
  for (const field of ['title', 'coverage', 'extractionText']) assert.equal(field in custom.body, false);
  assert.deepEqual(calls.map(call => call.inputMode), ['pdf', 'custom']);
  assert.ok(calls.every(call => call.sourceText === sourceText && !('pdf' in call)));
  assert.equal(env.services.chapters.list().length, 0);
  assert.equal((await create(env, pdf.body)).status, 201);
  assert.equal((await create(env, custom.body, { inputMode: undefined })).status, 201, 'missing create mode defaults to custom');
  await env.services.awaitIdle();
  assert.equal(calls.length, 2);
  assert.equal(briefs, 0);
});

test('review proofs reject source-only, cross-mode, edited source, replay and parallel duplicate creation', async t => {
  const env = await testServer(t, { key: 'fake-shared-key', providers: providers() });
  const local = await env.request('/api/pdf/extract', upload());
  const premature = await create(env, { inputMode: 'pdf', sourceText, importId: local.body.importId, ...output(sourceText) });
  assert.equal(premature.status, 409);
  const custom = await send(env);
  assert.equal((await create(env, custom.body, { inputMode: 'pdf' })).status, 409);
  assert.equal((await create(env, custom.body, { sourceText: `${sourceText}\n` })).body.error.code, 'TEXT_REVIEW_REQUIRED');
  const pdf = await env.request('/api/text/structure', env.json('POST', {
    inputMode: 'pdf', sourceText, importId: local.body.importId,
  }));
  assert.equal((await create(env, pdf.body, { inputMode: 'custom' })).status, 409);
  const results = await Promise.all([create(env, custom.body), create(env, custom.body)]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal((await create(env, custom.body)).status, 409);
  assert.equal(env.services.chapters.list().length, 1);
});

test('custom creation requires reviewed tasks and saves final edits without reparsing the source', async t => {
  const env = await testServer(t, { key: 'fake-shared-key', providers: providers() });
  const reviewed = await send(env);
  for (const extra of [
    { tasks: undefined, script: sourceText },
    { recognitionContext: undefined },
    { title: '' },
    { recognitionContext: 'One complete paragraph. Several sentences stay here.' },
  ]) assert.equal((await create(env, reviewed.body, extra)).status, 400);
  const copiedAfterEdit = await create(env, reviewed.body, {
    tasks: [{ text: recognitionContext, speaker: '', timestamp: '' }],
  });
  assert.equal(copiedAfterEdit.status, 400, 'context safety must be checked against the final edited tasks');
  const editedTasks = [{ text: 'The user intentionally rewrote this as one task.', speaker: 'Edited host', timestamp: '00:21' }];
  const created = await create(env, reviewed.body, { title: 'Edited title', tasks: editedTasks, recognitionContext: '' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.items.map(({ displayText, speaker, timestamp }) => ({ text: displayText, speaker, timestamp })), editedTasks);
  assert.equal(created.body.chapter.recognitionContext, '');
  assert.equal(created.body.chapter.briefStatus, 'done');
});

test('custom indexed model output passes the real provider and HTTP review boundary without recopying dialogue', async t => {
  const text = '[07:45] Host: It is like It is like soup. S-L-O-O? No, S-L-E-W.\nA wrapped line stays.\\\n\n[07:45] Unknown Speaker: Oh, not good.\n\n[13:32] Guest: You We answer any mail. A noun, right?\n\n[13:32] Unknown Speaker: All right?';
  const expectedTasks = [
    { text: 'It is like It is like soup. S-L-O-O? No, S-L-E-W.\nA wrapped line stays.\\', speaker: 'Host', timestamp: '07:45' },
    { text: 'Oh, not good.', speaker: 'Unknown Speaker', timestamp: '07:45' },
    { text: 'You We answer any mail. A noun, right?', speaker: 'Guest', timestamp: '13:32' },
    { text: 'All right?', speaker: 'Unknown Speaker', timestamp: '13:32' },
  ];
  let calls = 0;
  const env = await testServer(t, {
    key: 'fake-indexed-plan-key',
    fetch: async () => {
      calls++;
      return new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
          recognitionContext, taskIds: [1, 2, 3, 4],
        }) } }],
      }));
    },
  });
  const review = await send(env, text);
  assert.equal(review.status, 200);
  assert.equal(calls, 1);
  assert.equal(review.body.sourceText, text);
  assert.deepEqual(review.body.tasks, expectedTasks);
  assert.equal(typeof review.body.importId, 'string');
  assert.equal('taskIds' in review.body, false, 'internal model references are not the public API contract');
  assert.equal(env.services.chapters.list().length, 0, 'Send only prepares a review');
  const created = await create(env, review.body);
  assert.equal(created.status, 201);
  await env.services.awaitIdle();
  assert.equal(calls, 1, 'Create saves the review without an extra model request');
  assert.deepEqual(created.body.items.map(({ displayText, speaker, timestamp }) => ({
    text: displayText, speaker, timestamp,
  })), expectedTasks);
});

test('an incomplete indexed model plan cannot issue a review or create a partial chapter, and explicit retry works', async t => {
  let calls = 0;
  const env = await testServer(t, {
    key: 'fake-indexed-plan-key',
    fetch: async () => {
      calls++;
      return new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
          recognitionContext, taskIds: calls === 1 ? [1] : [1, 2],
        }) } }],
      }));
    },
  });
  const failed = await send(env);
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.hint, 'text_incomplete');
  assert.equal('importId' in failed.body, false);
  assert.equal('tasks' in failed.body, false);
  assert.equal(calls, 1, 'no automatic paid retry');
  assert.equal(env.services.chapters.list().length, 0);
  assert.equal((await create(env, { inputMode: 'custom', sourceText, ...output(sourceText) })).status, 409);
  const retried = await send(env);
  assert.equal(retried.status, 200);
  assert.equal(calls, 2, 'only an explicit second Send retries the request');
  assert.equal(retried.body.sourceText, sourceText);
  assert.deepEqual(retried.body.tasks, parseTasks(sourceText).map(({ text, speaker, timestamp }) => ({ text, speaker, timestamp })));
});

test('custom Send validates modes, requires a key, and rejects unknown or PDF review tokens without a provider call', async t => {
  let calls = 0;
  const env = await testServer(t, { providers: { ...providers(), structureText: async () => { calls++; return output(sourceText); } } });
  for (const body of [{ sourceText }, { inputMode: 'legacy', sourceText }, { inputMode: 'custom', sourceText: '' }]) {
    assert.equal((await env.request('/api/text/structure', env.json('POST', body))).status, 400);
  }
  assert.equal((await send(env)).body.error.code, 'API_KEY_MISSING');
  const local = await env.request('/api/pdf/extract', upload());
  assert.equal((await send(env, sourceText, { importId: local.body.importId })).status, 409);
  assert.equal(calls, 0);
  assert.equal(env.services.chapters.list().length, 0);
});

test('custom failures retain source text for explicit retry and use trusted generic English guidance', async t => {
  let calls = 0;
  const env = await testServer(t, { key: 'fake-shared-key', providers: {
    ...providers(),
    structureText: async () => {
      calls++;
      return { tasks: parseTasks(sourceText), recognitionContext: calls === 1 ? parseTasks(sourceText)[0].text : recognitionContext };
    },
  } });
  const failed = await send(env);
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.hint, 'text_context_invalid');
  assert.match(failed.body.error.message, /Your source text is still available/u);
  assert.doesNotMatch(failed.body.error.message, /PDF|\p{Script=Han}/u);
  assert.equal('importId' in failed.body, false);
  assert.equal(calls, 1, 'no automatic paid retry');
  const retried = await send(env);
  assert.equal(retried.status, 200);
  assert.equal(calls, 2);
});

test('parallel custom Send is keyed by exact source and releases its busy state after cancellation', async t => {
  let started, cancelled, calls = 0;
  const began = new Promise(resolve => { started = resolve; });
  const stopped = new Promise(resolve => { cancelled = resolve; });
  const env = await testServer(t, { key: 'fake-shared-key', providers: {
    ...providers(),
    structureText: async ({ signal, sourceText: text }) => {
      if (++calls > 1) return output(text);
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
        cancelled(); reject(new ProviderError('network'));
      }, { once: true }));
    },
  } });
  const controller = new AbortController();
  const pending = fetch(`${env.baseUrl}/api/text/structure`, {
    ...env.json('POST', { inputMode: 'custom', sourceText }), signal: controller.signal,
  });
  const rejected = assert.rejects(pending);
  await began;
  assert.equal((await send(env)).status, 409);
  assert.equal(calls, 1);
  controller.abort(); await rejected; await stopped;
  assert.equal((await send(env)).status, 200);
  assert.equal(calls, 2);
});

test('custom review storage is bounded and expired proofs cannot create chapters', async t => {
  const env = await testServer(t, { key: 'fake-shared-key', providers: providers() });
  let first, latest;
  for (let index = 0; index < 33; index++) {
    const result = await send(env, `Distinct source paragraph number ${index}.`);
    assert.equal(result.status, 200);
    first ??= result.body; latest = result.body;
  }
  assert.equal((await create(env, first)).status, 409);
  assert.equal((await create(env, latest)).status, 201);
  const expiring = await send(env);
  const future = Date.now() + 31 * 60 * 1000;
  t.mock.method(Date, 'now', () => future);
  assert.equal((await create(env, expiring.body)).status, 409);
});
