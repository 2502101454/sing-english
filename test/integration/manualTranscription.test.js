import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { testServer } from '../helpers/testServer.js';

const script = 'Hello world.\n\nA second paragraph.';
const context = 'Topic: friendly greetings.';
const seed = env => env.services.chapters.create({ title: 'Local rehearsal', script, recognitionContext: context });
const upload = (env, chapterId, kind, itemIds, bytes = Buffer.from('locally saved rehearsal')) => {
  const query = new URLSearchParams({ kind, durationMs: '2000' });
  if (kind === 'item') query.set('itemId', String(itemIds[0]));
  if (kind === 'batch') query.set('itemIds', itemIds.join(','));
  return env.request(`/api/chapters/${chapterId}/recordings?${query}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: bytes,
  });
};
const preference = (env, id, value, extra = {}) => env.request(`/api/chapters/${id}`,
  env.json('PATCH', { autoTranscribe: value, ...extra }));
const send = (env, id) => env.request(`/api/recordings/${id}/retranscribe`, { method: 'POST' });

test('new chapters save every recording kind locally by default; manual Send alone transcribes and compares', async t => {
  const calls = [];
  const env = await testServer(t, {
    key: 'fake-manual-key',
    providers: {
      transcribe: async args => { calls.push(args); return { text: 'Hello world. A second paragraph.' }; },
      generateBrief: async () => { throw new Error('Preference and recording must not generate a background'); },
    },
  });
  const initial = seed(env);
  const id = initial.chapter.id, itemIds = initial.items.map(item => item.id);
  assert.equal(initial.chapter.autoTranscribe, false);
  const recordings = [];
  for (const kind of ['chapter', 'item', 'batch']) {
    const saved = await upload(env, id, kind, itemIds);
    assert.equal(saved.status, 201);
    assert.equal(saved.body.recording.transcribeStatus, 'pending');
    assert.equal(saved.body.recording.transcribeError, null);
    assert.equal(saved.body.recording.transcript, null);
    assert.equal(saved.body.recording.compareStatus, 'none');
    recordings.push(saved.body.recording);
    const audio = await fetch(env.baseUrl + saved.body.recording.audioUrl);
    assert.equal(audio.status, 200);
    assert.equal(await audio.text(), 'locally saved rehearsal');
  }
  await env.services.awaitIdle();
  assert.equal(calls.length, 0);
  const pending = env.services.chapters.get(id);
  assert.equal(pending.practiceLog.length, 0);
  assert.equal(pending.comparison, null);
  assert.ok(pending.items.every(item => !item.comparedAt && !item.passed && item.score === 0));
  assert.equal((await send(env, recordings[2].id)).status, 202);
  await env.services.awaitIdle();
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['audio', 'brief', 'mimeType', 'settings']);
  assert.deepEqual(calls[0].brief, { summary: context, keywords: [] });
  const done = env.services.chapters.get(id);
  assert.equal(done.batchRecording.transcribeStatus, 'done');
  assert.equal(done.batchRecording.comparison.score, 100);
  assert.equal(done.practiceLog.length, 2);
  assert.equal(done.chapterRecording.transcribeStatus, 'pending');
  assert.equal(done.items[0].recording.transcribeStatus, 'pending');
  assert.equal(done.chapter.autoTranscribe, false, 'manual Send does not turn on future automatic requests');
});

test('automatic preference applies only to newly saved recordings, and local replacement preserves the previous judged score', async t => {
  let transcriptions = 0, briefs = 0;
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    transcribe: async () => { transcriptions++; return { text: 'Hello world.' }; },
    generateBrief: async () => { briefs++; return { rawText: JSON.stringify({ recognitionContext: context }) }; },
  } });
  const initial = seed(env), id = initial.chapter.id, itemIds = initial.items.map(item => item.id);
  const oldPending = await upload(env, id, 'chapter', itemIds);
  const on = await preference(env, id, true);
  assert.equal(on.status, 200);
  assert.equal(on.body.chapter.autoTranscribe, true);
  assert.equal(on.body.chapter.scriptVersion, initial.chapter.scriptVersion);
  assert.deepEqual(on.body.items, env.services.chapters.get(id).items);
  await env.services.awaitIdle();
  assert.equal(transcriptions, 0, 'enabling automatic mode never sends an earlier pending recording');
  assert.equal(briefs, 0);
  assert.equal(on.body.chapterRecording.id, oldPending.body.recording.id);
  assert.equal(on.body.chapterRecording.transcribeStatus, 'pending');
  const automatic = await upload(env, id, 'item', itemIds);
  assert.equal(automatic.status, 201);
  await env.services.awaitIdle();
  assert.equal(transcriptions, 1);
  const judged = env.services.chapters.get(id);
  assert.equal(judged.items[0].score, 100);
  assert.equal(judged.items[0].passed, true);
  const off = await preference(env, id, false);
  assert.equal(off.status, 200);
  assert.deepEqual(off.body.items, judged.items, 'changing only the preference preserves practice and its source');
  const local = await upload(env, id, 'item', itemIds, Buffer.from('another local rehearsal'));
  await env.services.awaitIdle();
  assert.equal(local.body.recording.transcribeStatus, 'pending');
  assert.equal(local.body.replacedRecordingId, automatic.body.recording.id);
  assert.equal(transcriptions, 1);
  assert.equal(briefs, 0);
  const after = env.services.chapters.get(id);
  assert.equal(after.items[0].score, judged.items[0].score);
  assert.equal(after.items[0].comparedAt, judged.items[0].comparedAt);
  assert.equal(after.items[0].resultSource, null, 'replacing the judged audio does not falsely attribute its score to the pending take');
  assert.equal(after.practiceLog.length, judged.practiceLog.length);
  assert.equal(after.practiceLog[0].recordingId, null, 'history survives replacement of its old audio');
  const pendingBytes = await readFile(env.services.recordings.audioPath(local.body.recording.id).filePath);
  assert.equal(pendingBytes.toString(), 'another local rehearsal');
});

test('automatic preference is strictly boolean and invalid combined updates are atomic', async t => {
  let providerCalls = 0;
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    transcribe: async () => { providerCalls++; return { text: '' }; },
    generateBrief: async () => { providerCalls++; return { rawText: '' }; },
  } });
  const initial = seed(env), id = initial.chapter.id;
  for (const value of [null, 0, 1, '', 'false', 'true', [], {}]) {
    const invalid = await preference(env, id, value, { title: 'Must not change' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.field, 'autoTranscribe');
    assert.deepEqual(env.services.chapters.get(id), initial);
  }
  assert.equal((await preference(env, id, true, { tasks: [] })).status, 400);
  assert.deepEqual(env.services.chapters.get(id), initial);
  const valid = await preference(env, id, true, { title: 'Renamed safely' });
  assert.equal(valid.status, 200);
  assert.equal(valid.body.chapter.title, 'Renamed safely');
  assert.equal(valid.body.chapter.autoTranscribe, true);
  assert.deepEqual(valid.body.items, initial.items);
  assert.equal(valid.body.chapter.recognitionContext, initial.chapter.recognitionContext);
  assert.equal(valid.body.chapter.scriptVersion, initial.chapter.scriptVersion);
  await env.services.awaitIdle();
  assert.equal(providerCalls, 0);
});

test('a rapid duplicate manual Send is rejected while the first request is running', async t => {
  let resolveTranscript;
  let calls = 0;
  const completed = new Promise(resolve => { resolveTranscript = resolve; });
  t.after(() => resolveTranscript({ text: 'Hello world.' }));
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    transcribe: async () => { calls++; return completed; },
  } });
  const initial = seed(env);
  const saved = await upload(env, initial.chapter.id, 'item', initial.items.map(item => item.id));
  assert.equal((await send(env, saved.body.recording.id)).status, 202);
  const duplicate = await send(env, saved.body.recording.id);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'BUSY');
  resolveTranscript({ text: 'Hello world.' });
  await env.services.awaitIdle();
  assert.equal(calls, 1);
  assert.equal(env.services.chapters.get(initial.chapter.id).practiceLog.length, 1);
});

test('manual recordings stay pending without a key or when too large, and explicit Send reports the actionable failure', async t => {
  const noKey = await testServer(t, { fetch: async () => { throw new Error('No cloud request is authorized'); } });
  const offline = seed(noKey);
  const saved = await upload(noKey, offline.chapter.id, 'item', offline.items.map(item => item.id));
  assert.equal(saved.body.recording.transcribeStatus, 'pending');
  const missingKey = await send(noKey, saved.body.recording.id);
  assert.equal(missingKey.status, 409);
  assert.equal(missingKey.body.error.code, 'API_KEY_MISSING');
  assert.equal(noKey.services.recordings.get(saved.body.recording.id).transcribeStatus, 'pending');
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    transcribe: async () => { throw new Error('Oversized pending recording must not be sent'); },
  } });
  const initial = seed(env);
  const large = await upload(env, initial.chapter.id, 'item', initial.items.map(item => item.id), Buffer.alloc(25 * 1024 * 1024 + 1));
  assert.equal(large.status, 201);
  assert.equal(large.body.recording.transcribeStatus, 'pending');
  assert.equal((await send(env, large.body.recording.id)).body.error.code, 'AUDIO_TOO_LARGE');
  assert.equal(env.services.recordings.get(large.body.recording.id).transcribeStatus, 'pending');
});

test('save reads the preference at file commit, and repeated local takes never schedule requests', async t => {
  let calls = 0;
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    transcribe: async () => { calls++; return { text: 'Hello world.' }; },
  } });
  const initial = seed(env), id = initial.chapter.id, itemId = initial.items[0].id;
  const save = () => env.services.recordings.save({
    chapterId: id, kind: 'item', itemId, mimeType: 'audio/webm', durationMs: 2000, bytes: Buffer.from('local audio'),
  });
  const pendingOn = save();
  await env.services.chapters.update(id, { autoTranscribe: true });
  await pendingOn;
  await env.services.awaitIdle();
  assert.equal(calls, 1, 'the setting saved before the audio commit is authoritative');
  const pendingOff = save();
  await env.services.chapters.update(id, { autoTranscribe: false });
  assert.equal((await pendingOff).recording.transcribeStatus, 'pending');
  for (let index = 0; index < 3; index++) assert.equal((await save()).recording.transcribeStatus, 'pending');
  await env.services.awaitIdle();
  assert.equal(calls, 1);
  assert.equal((await readdir(path.join(env.dataDir, 'recordings'))).length, 1);
});

test('manually submitting an older chapter recording cannot replace current task results or leak current answers', async t => {
  const calls = [];
  const env = await testServer(t, { key: 'fake-manual-key', providers: {
    generateBrief: async () => ({ rawText: JSON.stringify({ recognitionContext: context }) }),
    transcribe: async args => { calls.push(args); return { text: 'Hello world.' }; },
  } });
  const initial = seed(env), id = initial.chapter.id;
  const old = await upload(env, id, 'chapter', initial.items.map(item => item.id));
  await env.services.chapters.update(id, { script: 'Different current task content.' });
  await env.services.awaitIdle();
  const current = env.services.chapters.get(id);
  assert.equal(current.chapterRecording.compareStatus, 'stale');
  assert.equal((await send(env, old.body.recording.id)).status, 202);
  await env.services.awaitIdle();
  const after = env.services.chapters.get(id);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].brief, { summary: '', keywords: [] });
  assert.equal(Object.hasOwn(calls[0], 'script'), false);
  assert.deepEqual(after.items, current.items);
  assert.equal(after.practiceLog.length, current.practiceLog.length);
});
