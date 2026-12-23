import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm } from 'node:fs/promises';
import { testServer } from '../helpers/testServer.js';
import { sweep } from '../../src/storage/sweep.js';

const tasks = [
  { text: 'The first paragraph has two sentences. Let us begin.', speaker: 'Lindsay', timestamp: '00:18' },
  { text: 'This paragraph is intentionally skipped.', speaker: 'Michelle', timestamp: '00:42' },
  { text: 'Here comes another paragraph. Keep reading.', speaker: 'Lindsay', timestamp: '01:12' },
  { text: 'A final paragraph for later.', speaker: 'Michelle', timestamp: '01:35' },
];
const brief = { summary: 'A discussion about taking turns.', keywords: ['paragraph', 'reading'] };
const providers = (transcribe) => ({
  generateBrief: async () => ({ rawText: JSON.stringify(brief) }),
  extractPdfLocally: async () => ({ extractionText: tasks.map(task => `[${task.timestamp}] ${task.speaker}: ${task.text}`).join('\n\n'), coverage: { pageCount: 1, processedPages: 1 } }),
  structureText: async () => ({ tasks, recognitionContext: 'A discussion about taking turns.\n\nKey terms: paragraph; reading' }),
  transcribe,
});
const audio = Buffer.from('one complete shared audio recording');
function upload(env, chapterId, kind, { itemId, itemIds, bytes = audio } = {}) {
  const query = new URLSearchParams({ kind, durationMs: '3000' });
  if (itemId !== undefined) query.set('itemId', String(itemId));
  if (itemIds !== undefined) query.set('itemIds', itemIds.join(','));
  return env.request(`/api/chapters/${chapterId}/recordings?${query}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: bytes,
  });
}
async function create(env, mode = 'custom') {
  const sourceText = tasks.map(task => `[${task.timestamp}] ${task.speaker}: ${task.text}`).join('\n\n');
  if (mode === 'custom' && !env.settings.apiKeyConfigured) {
    // Seed an earlier chapter for offline recording/selection tests.
    return env.services.chapters.create({ title: 'Selected paragraphs', inputMode: 'custom', script: sourceText });
  }
  let importId;
  if (mode === 'pdf') {
    const form = new FormData();
    form.append('file', new Blob(['%PDF-test-fixture'], { type: 'application/pdf' }), 'episode.pdf');
    const review = await env.request('/api/pdf/extract', { method: 'POST', body: form });
    assert.equal(review.status, 200);
    importId = review.body.importId;
  }
  const structured = await env.request('/api/text/structure', env.json('POST', { inputMode: mode, importId, sourceText }));
  assert.equal(structured.status, 200);
  const created = await env.request('/api/chapters', env.json('POST', {
    title: 'Selected paragraphs', inputMode: mode, importId: structured.body.importId, sourceText,
    recognitionContext: structured.body.recognitionContext, tasks: structured.body.tasks,
  }));
  assert.equal(created.status, 201);
  return created.body;
}
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('The expected asynchronous operation did not start.');
}

for (const mode of ['custom', 'pdf']) {
  test(`${mode}: selected paragraphs share one recording and ASR request, with separate task results`, async t => {
    const calls = [], transcripts = [tasks[1].text, `${tasks[0].text} ${tasks[2].text}`];
    const env = await testServer(t, { autoTranscribe: true,
      key: 'fake-continuous-test-key',
      providers: providers(async args => { calls.push(args); return { text: transcripts.shift() }; }),
    });
    const initial = await create(env, mode);
    const id = initial.chapter.id;
    await env.services.awaitIdle();
    const savedSingle = await upload(env, id, 'item', { itemId: initial.items[1].id });
    await env.services.awaitIdle();
    const before = env.services.chapters.get(id);
    const saved = await upload(env, id, 'batch', { itemIds: [initial.items[2].id, initial.items[0].id] });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.recording.kind, 'batch');
    assert.deepEqual(saved.body.recording.itemIds, [initial.items[0].id, initial.items[2].id]);
    assert.equal(saved.body.recording.items[0].speaker, 'Lindsay');
    assert.equal(saved.body.recording.items[0].timestamp, '00:18');
    await env.services.awaitIdle();
    const detail = env.services.chapters.get(id);
    assert.equal(calls.length, 2, 'the second request transcribes the whole selection exactly once');
    assert.deepEqual(Object.keys(calls[1]).sort(), ['audio', 'brief', 'mimeType', 'settings']);
    assert.deepEqual(calls[1].brief, { summary: 'A discussion about taking turns.\n\nKey terms: paragraph; reading', keywords: [] });
    assert.deepEqual(calls[1].audio, audio);
    assert.equal(detail.batchRecording.comparison.score, 100);
    assert.equal(detail.batchRecording.comparison.totalCount, 2);
    assert.equal(detail.batchRecording.comparison.passedCount, 2);
    assert.deepEqual(detail.batchRecording.comparison.items.map(item => item.itemId), saved.body.recording.itemIds);
    assert.ok(detail.batchRecording.comparison.items.every(item => item.passed));
    assert.deepEqual(detail.items[1], before.items[1], 'a skipped task, its score, and its recording remain untouched');
    assert.equal(detail.items[0].recording, null, 'shared audio is not represented as a separate task clip');
    assert.equal(detail.items[0].batchRecordingId, detail.batchRecording.id);
    assert.equal(detail.items[2].batchRecordingId, detail.batchRecording.id);
    assert.deepEqual(detail.items[0].resultSource, { recordingId: detail.batchRecording.id, kind: 'batch' });
    assert.deepEqual(detail.items[2].resultSource, { recordingId: detail.batchRecording.id, kind: 'batch' });
    assert.equal(detail.items[3].batchRecordingId, null);
    assert.equal(detail.items[3].resultSource, null);
    assert.equal(detail.items[3].practiced, false);
    assert.deepEqual(detail.progress, { totalCount: 4, practicedCount: 3, passedCount: 3 });
    assert.equal(env.services.chapters.list()[0].practicedCount, 3);
    assert.equal(detail.comparison, null, 'a selection does not create a full-chapter score');
    assert.equal(detail.chapterRecording, null);
    const logs = detail.practiceLog.filter(entry => entry.practiceMode === 'batch');
    assert.equal(logs.length, 2);
    assert.deepEqual(logs.map(entry => entry.itemSeq).sort(), [1, 3]);
    assert.ok(logs.every(entry => entry.recordingId === detail.batchRecording.id));
    assert.equal(detail.items[1].recording.id, savedSingle.body.recording.id);
    const playback = await fetch(env.baseUrl + detail.batchRecording.audioUrl);
    assert.equal(playback.status, 200);
    assert.deepEqual(Buffer.from(await playback.arrayBuffer()), audio);
  });
}

test('batch selection validation rejects missing, duplicate, foreign, and invalid ids before writing audio', async t => {
  const env = await testServer(t);
  const initial = await create(env);
  const other = env.services.chapters.create({ title: 'Other', script: 'Another paragraph.' });
  const [first, second] = initial.items;
  for (const ids of [
    undefined, [], [first.id], [first.id, first.id], [first.id, other.items[0].id],
    [first.id, 999999], [first.id, -1], [first.id, Number.MAX_SAFE_INTEGER + 1],
  ]) {
    const saved = await upload(env, initial.chapter.id, 'batch', { itemIds: ids });
    assert.equal(saved.status, 400);
    assert.equal(saved.body.error.code, 'VALIDATION_ERROR');
    assert.equal(saved.body.error.field, 'itemIds');
  }
  assert.deepEqual(await readdir(`${env.dataDir}/recordings`), []);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS count FROM recordings').get().count, 0);
  const saved = await upload(env, initial.chapter.id, 'batch', { itemIds: [second.id, first.id] });
  assert.equal(saved.status, 201);
  const detail = env.services.chapters.get(initial.chapter.id);
  assert.equal(detail.batchRecording.transcribeStatus, 'pending');
  assert.equal(detail.batchRecording.transcribeError, null);
  assert.equal(detail.progress.practicedCount, 2);
  assert.ok(detail.items.slice(0, 2).every(item => item.practiced && !item.comparedAt));
});

test('batch replacement keeps other recording types and history; failed saves roll back their file and rows', async t => {
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(async () => ({ text: tasks.map(task => task.text).join(' ') })),
  });
  const initial = await create(env);
  const id = initial.chapter.id;
  await env.services.awaitIdle();
  const chapter = await upload(env, id, 'chapter');
  await env.services.awaitIdle();
  const single = await upload(env, id, 'item', { itemId: initial.items[0].id });
  await env.services.awaitIdle();
  const first = await upload(env, id, 'batch', { itemIds: initial.items.slice(0, 2).map(item => item.id) });
  await env.services.awaitIdle();
  const next = await upload(env, id, 'batch', { itemIds: initial.items.slice(2).map(item => item.id) });
  await env.services.awaitIdle();
  assert.equal(next.body.replacedRecordingId, first.body.recording.id);
  assert.throws(() => env.services.recordings.get(first.body.recording.id), { code: 'NOT_FOUND' });
  const detail = env.services.chapters.get(id);
  assert.equal(detail.chapterRecording.id, chapter.body.recording.id);
  assert.equal(detail.items[0].recording.id, single.body.recording.id);
  assert.equal(detail.batchRecording.id, next.body.recording.id);
  assert.equal(detail.practiceLog.filter(log => log.practiceMode === 'batch' && log.recordingId === null).length, 2);
  const beforeFiles = (await readdir(`${env.dataDir}/recordings`)).sort();
  const beforeRows = env.db.prepare('SELECT * FROM recordings ORDER BY id').all();
  const beforeItems = env.services.chapters.get(id).items;
  env.db.exec("CREATE TRIGGER reject_batch BEFORE INSERT ON recordings WHEN NEW.kind='batch' BEGIN SELECT RAISE(ABORT, 'test write failure'); END;");
  const failed = await upload(env, id, 'batch', { itemIds: initial.items.slice(0, 2).map(item => item.id) });
  assert.equal(failed.status, 500);
  assert.equal(failed.body.error.code, 'STORAGE_ERROR');
  assert.deepEqual(env.db.prepare('SELECT * FROM recordings ORDER BY id').all(), beforeRows);
  assert.deepEqual(env.services.chapters.get(id).items, beforeItems, 'a rolled-back replacement restores result source references');
  assert.deepEqual((await readdir(`${env.dataDir}/recordings`)).sort(), beforeFiles);
  for (const row of beforeRows) assert.deepEqual(await readFile(env.services.recordings.audioPath(row.id).filePath), audio);
  env.db.exec('DROP TRIGGER reject_batch');
});

test('content edits preserve the shared audio and snapshots but stale replies cannot update replacement tasks', async t => {
  let release;
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(() => new Promise(resolve => { release = resolve; })),
  });
  const initial = await create(env);
  await env.services.awaitIdle();
  const saved = await upload(env, initial.chapter.id, 'batch', { itemIds: initial.items.slice(0, 2).map(item => item.id) });
  await waitFor(() => Boolean(release));
  const edited = await env.services.chapters.update(initial.chapter.id, { script: 'This is replacement material. It stays in one task.' });
  assert.equal(edited.batchRecording.id, saved.body.recording.id);
  assert.equal(edited.batchRecording.compareStatus, 'stale');
  assert.equal(edited.batchRecording.items[0].text, tasks[0].text);
  assert.equal(edited.items[0].batchRecordingId, null);
  release({ text: `${tasks[0].text} ${tasks[1].text}` });
  await env.services.awaitIdle();
  const detail = env.services.chapters.get(initial.chapter.id);
  assert.equal(detail.batchRecording.compareStatus, 'stale');
  assert.equal(detail.batchRecording.comparison, null);
  assert.equal(detail.items[0].passed, false);
  assert.equal(detail.items[0].comparedAt, null);
  assert.equal(detail.items[0].resultSource, null);
  assert.equal(detail.practiceLog.length, 0);
  assert.deepEqual(await readFile(env.services.recordings.audioPath(saved.body.recording.id).filePath), audio);
});

test('a slow earlier batch cannot overwrite a task recorded later on its own', async t => {
  const pending = [];
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(() => new Promise(resolve => pending.push(resolve))),
  });
  const initial = await create(env);
  await env.services.awaitIdle();
  const batch = await upload(env, initial.chapter.id, 'batch', { itemIds: [initial.items[0].id, initial.items[2].id] });
  await waitFor(() => pending.length === 1);
  const single = await upload(env, initial.chapter.id, 'item', { itemId: initial.items[0].id });
  await waitFor(() => pending.length === 2);
  pending[1]({ text: 'Unrelated speech.' });
  await waitFor(() => env.services.chapters.get(initial.chapter.id).items[0].comparedAt);
  pending[0]({ text: `${tasks[0].text} ${tasks[2].text}` });
  await env.services.awaitIdle();
  const detail = env.services.chapters.get(initial.chapter.id);
  assert.equal(detail.items[0].score, 0, 'the later single attempt owns the current task result');
  assert.deepEqual(detail.items[0].resultSource, { recordingId: single.body.recording.id, kind: 'item' });
  assert.equal(detail.items[2].score, 100);
  assert.deepEqual(detail.items[2].resultSource, { recordingId: batch.body.recording.id, kind: 'batch' });
  assert.equal(detail.items[1].comparedAt, null);
  assert.equal(detail.batchRecording.comparison.score, 100, 'the shared audio still keeps its own factual result');
  assert.equal(detail.practiceLog.length, 3);
});

test('current result sources follow single and batch practice while each retains its own audio and transcript', async t => {
  const transcripts = [
    'Unrelated speech.', `${tasks[0].text} ${tasks[2].text}`, 'Unrelated speech.', tasks[0].text,
  ];
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(async () => ({ text: transcripts.shift() })),
  });
  const initial = await create(env);
  const id = initial.chapter.id, itemId = initial.items[0].id;
  const selected = [itemId, initial.items[2].id];
  await env.services.awaitIdle();
  const single = await upload(env, id, 'item', { itemId });
  await env.services.awaitIdle();
  let detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 0);
  assert.deepEqual(detail.items[0].resultSource, { recordingId: single.body.recording.id, kind: 'item' });

  const batch = await upload(env, id, 'batch', { itemIds: selected });
  await env.services.awaitIdle();
  detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 100);
  assert.deepEqual(detail.items[0].resultSource, { recordingId: batch.body.recording.id, kind: 'batch' });
  assert.equal(detail.items[0].recording.id, single.body.recording.id);
  assert.equal(detail.items[0].recording.transcript, 'Unrelated speech.');

  const failedBatch = await upload(env, id, 'batch', { itemIds: selected });
  await env.services.awaitIdle();
  detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 0);
  assert.deepEqual(detail.items[0].resultSource, { recordingId: failedBatch.body.recording.id, kind: 'batch' });

  const nextSingle = await upload(env, id, 'item', { itemId });
  await env.services.awaitIdle();
  detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 100);
  assert.deepEqual(detail.items[0].resultSource, { recordingId: nextSingle.body.recording.id, kind: 'item' });
  assert.equal(detail.batchRecording.id, failedBatch.body.recording.id);
  assert.equal(detail.batchRecording.comparison.score, 0);
  assert.equal(detail.batchRecording.transcript, 'Unrelated speech.');
});

test('a slow earlier single cannot replace the source or score of a newer batch result', async t => {
  const pending = [];
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(() => new Promise(resolve => pending.push(resolve))),
  });
  const initial = await create(env);
  await env.services.awaitIdle();
  await upload(env, initial.chapter.id, 'item', { itemId: initial.items[0].id });
  await waitFor(() => pending.length === 1);
  const batch = await upload(env, initial.chapter.id, 'batch', { itemIds: [initial.items[0].id, initial.items[2].id] });
  await waitFor(() => pending.length === 2);
  pending[1]({ text: `${tasks[0].text} ${tasks[2].text}` });
  await waitFor(() => env.services.chapters.get(initial.chapter.id).items[0].comparedAt);
  pending[0]({ text: 'Unrelated speech.' });
  await env.services.awaitIdle();
  const detail = env.services.chapters.get(initial.chapter.id);
  assert.equal(detail.items[0].score, 100);
  assert.deepEqual(detail.items[0].resultSource, { recordingId: batch.body.recording.id, kind: 'batch' });
  assert.equal(detail.items[0].recording.transcript, 'Unrelated speech.');
  assert.equal(detail.practiceLog.length, 3);
});

test('pending recordings keep existing sources; replaced or missing source audio clears only its reference', async t => {
  const pending = [];
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-continuous-test-key',
    providers: providers(() => new Promise((resolve, reject) => pending.push({ resolve, reject }))),
  });
  const initial = await create(env);
  const id = initial.chapter.id, itemId = initial.items[0].id;
  await env.services.awaitIdle();
  const single = await upload(env, id, 'item', { itemId });
  await waitFor(() => pending.length === 1);
  pending[0].resolve({ text: tasks[0].text });
  await env.services.awaitIdle();

  const batch = await upload(env, id, 'batch', { itemIds: [itemId, initial.items[2].id] });
  await waitFor(() => pending.length === 2);
  assert.equal(env.services.chapters.get(id).items[0].score, 100);
  assert.deepEqual(env.services.chapters.get(id).items[0].resultSource, { recordingId: single.body.recording.id, kind: 'item' });
  pending[1].resolve({ text: `${tasks[0].text} ${tasks[2].text}` });
  await env.services.awaitIdle();
  assert.deepEqual(env.services.chapters.get(id).items[0].resultSource, { recordingId: batch.body.recording.id, kind: 'batch' });

  const replacement = await upload(env, id, 'batch', { itemIds: [initial.items[1].id, initial.items[3].id] });
  await waitFor(() => pending.length === 3);
  let detail = env.services.chapters.get(id);
  assert.equal(replacement.body.replacedRecordingId, batch.body.recording.id);
  assert.equal(detail.items[0].score, 100);
  assert.equal(detail.items[0].resultSource, null, 'retained scores do not point at the new selection or older single audio');
  assert.equal(detail.items[2].resultSource, null);
  assert.equal(detail.items[0].recording.id, single.body.recording.id);
  pending[2].reject(Object.assign(new Error('test network failure'), { category: 'network' }));
  await env.services.awaitIdle();
  detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 100);
  assert.equal(detail.items[0].resultSource, null);

  const nextSingle = await upload(env, id, 'item', { itemId });
  await waitFor(() => pending.length === 4);
  pending[3].resolve({ text: tasks[0].text });
  await env.services.awaitIdle();
  assert.deepEqual(env.services.chapters.get(id).items[0].resultSource, { recordingId: nextSingle.body.recording.id, kind: 'item' });
  await rm(env.services.recordings.audioPath(nextSingle.body.recording.id).filePath);
  await sweep({ db: env.db, dataDir: env.dataDir });
  detail = env.services.chapters.get(id);
  assert.equal(detail.items[0].score, 100);
  assert.equal(detail.items[0].resultSource, null);
  assert.equal(detail.items[0].recording, null);
  assert.deepEqual(env.db.pragma('foreign_key_check'), []);
});
