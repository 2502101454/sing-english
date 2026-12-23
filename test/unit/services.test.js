import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/db/database.js';
import { sweep } from '../../src/storage/sweep.js';
import { createServices } from '../../src/services/index.js';

async function fixture(t, configured = true, overrides = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-english-services-'));
  const db = openDatabase(dataDir);
  const services = createServices({
    settings: { apiKeyConfigured: configured, apiKey: configured ? 'test-secret' : null },
    db, dataDir, events: new EventEmitter(),
    providers: {
      generateBrief: async () => ({ rawText: JSON.stringify({ summary: 'A conversation about greetings.', keywords: [] }) }),
      transcribe: async () => ({ text: 'Hello world.' }),
      ...overrides,
    },
  });
  // These existing scenarios exercise automatic transcription. New chapters
  // in production start with it off; explicitly opt this fixture into it.
  const create = services.chapters.create;
  services.chapters.create = payload => {
    const result = create(payload);
    db.prepare('UPDATE chapters SET auto_transcribe=1 WHERE id=?').run(result.chapter.id);
    return services.chapters.get(result.chapter.id);
  };
  t.after(async () => { services.close(); db.close(); await rm(dataDir, { recursive: true, force: true }); });
  const save = (chapterId, itemId = null, bytes = Buffer.from('test-audio')) =>
    services.recordings.save({ chapterId, itemId, kind: itemId === null ? 'chapter' : 'item',
      bytes, mimeType: 'audio/webm', durationMs: 2000 });
  return { dataDir, db, services, save };
}

test('without a key, chapter and recordings persist while every provider remains unused', async t => {
  const fail = () => { throw new Error('Provider must not be called'); };
  const { services, save } = await fixture(t, false, { generateBrief: fail, transcribe: fail });
  const initial = services.chapters.create({ title: ' My chapter ', script: 'Hello world.\n\nHow are you?' });
  assert.equal(initial.chapter.title, 'My chapter');
  assert.equal(initial.chapter.briefStatus, 'no_api_key');
  assert.equal(initial.items.length, 2);
  assert.ok(initial.items.every(item => !item.passed && item.score === 0));
  assert.ok(initial.items.every(item => !item.practiced && item.comparedAt === null));
  assert.deepEqual(initial.progress, { totalCount: 2, practicedCount: 0, passedCount: 0 });
  const { recording } = await save(initial.chapter.id);
  assert.equal(recording.transcribeStatus, 'failed');
  assert.equal(recording.transcribeError, 'auth');
  assert.equal(services.chapters.get(initial.chapter.id).practiceLog.length, 0);
  assert.throws(() => services.recordings.retranscribe(recording.id), { code: 'API_KEY_MISSING' });
});

test('chapter comparison, item practice, replacements and script edits preserve the correct data', async t => {
  let transcript = 'Hello world.';
  const { services, save, dataDir } = await fixture(t, true, {
    transcribe: async () => ({ text: transcript }),
  });
  const initial = services.chapters.create({ title: 'Greeting', script: 'Hello world.\n\nHow are you?' });
  const id = initial.chapter.id;
  await services.awaitIdle();
  const first = await save(id);
  await services.awaitIdle();
  let detail = services.chapters.get(id);
  assert.deepEqual(detail.items.map(item => item.passed), [true, false]);
  assert.equal(detail.comparison.chapterScore, 40);
  assert.equal(detail.practiceLog.length, 1);

  transcript = 'How are you?';
  const item = await save(id, detail.items[1].id);
  await services.awaitIdle();
  detail = services.chapters.get(id);
  assert.ok(detail.items.every(sentence => sentence.passed));
  assert.equal(detail.comparison.chapterScore, 40, 'item practice must not rewrite the chapter score');
  assert.equal(detail.practiceLog.length, 2);
  assert.equal(detail.practiceLog[0].type, 'item');
  assert.equal(detail.progress.practicedCount, 2);

  const beforeRename = structuredClone(detail);
  const renamed = await services.chapters.update(id, { title: 'New title' });
  beforeRename.chapter.title = renamed.chapter.title;
  beforeRename.chapter.updatedAt = renamed.chapter.updatedAt;
  assert.deepEqual(renamed, beforeRename, 'title edits do not reset practice');

  transcript = 'Hello world. How are you?';
  const replacement = await save(id);
  await services.awaitIdle();
  assert.equal(replacement.replacedRecordingId, first.recording.id);
  assert.throws(() => services.recordings.get(first.recording.id), { code: 'NOT_FOUND' });
  detail = services.chapters.get(id);
  assert.equal(detail.items[1].recording.id, item.recording.id);
  assert.equal(detail.comparison.chapterScore, 100);
  assert.equal(detail.practiceLog.length, 3);
  assert.equal(detail.practiceLog.at(-1).recordingId, null);
  assert.equal((await readdir(path.join(dataDir, 'recordings'))).length, 2);

  const edited = await services.chapters.update(id, { script: 'A new sentence.' });
  await services.awaitIdle();
  assert.equal(edited.chapter.scriptVersion, 2);
  assert.equal(edited.chapterRecording.id, replacement.recording.id);
  assert.equal(edited.comparison, null);
  assert.equal(edited.items.length, 1);
  assert.equal(edited.items[0].recording, null);
  assert.equal(edited.items[0].score, 0);
  assert.equal(edited.practiceLog.length, 3);
  assert.equal((await readdir(path.join(dataDir, 'recordings'))).length, 1);
  await services.chapters.remove(id);
  assert.deepEqual(services.chapters.list(), []);
  assert.deepEqual(await readdir(path.join(dataDir, 'recordings')), []);
});

test('failed recording insertion rolls back the old recording and removes the newly written file', async t => {
  const { services, db, save, dataDir } = await fixture(t, false);
  const chapter = services.chapters.create({ title: 'Rollback', script: 'Hello world.' });
  const first = await save(chapter.chapter.id, null, Buffer.from('original-bytes'));
  db.exec("CREATE TRIGGER fail_recording_insert BEFORE INSERT ON recordings BEGIN SELECT RAISE(ABORT, 'injected fault'); END;");
  await assert.rejects(save(chapter.chapter.id, null, Buffer.from('replacement')), { code: 'STORAGE_ERROR' });
  assert.equal(services.chapters.get(chapter.chapter.id).chapterRecording.id, first.recording.id);
  const oldPath = services.recordings.audioPath(first.recording.id).filePath;
  assert.equal((await readFile(oldPath)).toString(), 'original-bytes');
  assert.equal((await readdir(path.join(dataDir, 'recordings'))).length, 1);
});

test('short audio never replaces an existing recording', async t => {
  const { services, save } = await fixture(t, false);
  const chapter = services.chapters.create({ title: 'Short', script: 'Hello world.' });
  const first = await save(chapter.chapter.id);
  await assert.rejects(services.recordings.save({
    chapterId: chapter.chapter.id, kind: 'chapter', durationMs: 500,
    mimeType: 'audio/webm', bytes: Buffer.from('audio'),
  }), { code: 'VALIDATION_ERROR' });
  assert.equal(services.chapters.get(chapter.chapter.id).chapterRecording.id, first.recording.id);
});

test('concurrent uploads each acknowledge their own recording and leave only the latest file', async t => {
  const { services, save, dataDir } = await fixture(t, false);
  const chapter = services.chapters.create({ title: 'Concurrent uploads', script: 'Hello world.' });
  const acknowledgements = await Promise.all(Array.from({ length: 8 }, (_, index) =>
    save(chapter.chapter.id, null, Buffer.from(`upload-${index}`))));
  assert.ok(acknowledgements.every(result => result.recording?.id));
  assert.equal(new Set(acknowledgements.map(result => result.recording.id)).size, 8);
  assert.equal((await readdir(path.join(dataDir, 'recordings'))).length, 1);
  const latest = services.chapters.get(chapter.chapter.id).chapterRecording;
  assert.ok(acknowledgements.some(result => result.recording.id === latest.id));
});

test('transcription arriving after a script edit is saved as stale without changing new sentences', async t => {
  let resolveTranscript;
  let signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const { services, save } = await fixture(t, true, {
    transcribe: async () => {
      signalStarted();
      return new Promise(resolve => { resolveTranscript = resolve; });
    },
  });
  const chapter = services.chapters.create({ title: 'Version', script: 'Hello world.' });
  await services.awaitIdle();
  const recording = await save(chapter.chapter.id);
  await started;
  await services.chapters.update(chapter.chapter.id, { script: 'A different sentence.' });
  resolveTranscript({ text: 'Hello world.' });
  await services.awaitIdle();
  const detail = services.chapters.get(chapter.chapter.id);
  assert.equal(detail.chapterRecording.id, recording.recording.id);
  assert.equal(detail.chapterRecording.transcript, 'Hello world.');
  assert.equal(detail.chapterRecording.compareStatus, 'stale');
  assert.equal(detail.items[0].score, 0);
  assert.equal(detail.comparison, null);
  assert.deepEqual(detail.practiceLog, []);
});

test('a provider result for a replaced recording cannot restore it or change its replacement', async t => {
  const resolvers = [];
  const { services, save } = await fixture(t, true, {
    transcribe: () => new Promise(resolve => resolvers.push(resolve)),
  });
  const chapter = services.chapters.create({ title: 'Race', script: 'Hello world.' });
  await services.awaitIdle();
  const first = await save(chapter.chapter.id);
  while (!resolvers.length) await new Promise(resolve => setImmediate(resolve));
  const second = await save(chapter.chapter.id);
  while (resolvers.length < 2) await new Promise(resolve => setImmediate(resolve));
  resolvers[1]({ text: 'Hello world.' });
  resolvers[0]({ text: 'incorrect result' });
  await services.awaitIdle();
  const detail = services.chapters.get(chapter.chapter.id);
  assert.equal(detail.chapterRecording.id, second.recording.id);
  assert.equal(detail.chapterRecording.transcript, 'Hello world.');
  assert.equal(detail.comparison.chapterScore, 100);
  assert.equal(detail.practiceLog.length, 1);
  assert.throws(() => services.recordings.get(first.recording.id), { code: 'NOT_FOUND' });
});

test('a superseded brief result is ignored even if the provider ignores cancellation', async t => {
  const jobs = [];
  const { services } = await fixture(t, true, {
    generateBrief: () => new Promise(resolve => jobs.push(resolve)),
  });
  const chapter = services.chapters.create({ title: 'Brief race', script: 'First topic.' });
  await services.chapters.update(chapter.chapter.id, { script: 'Second topic.' });
  assert.equal(jobs.length, 2);
  jobs[1]({ rawText: JSON.stringify({ summary: 'The current topic.', keywords: ['Second'] }) });
  jobs[0]({ rawText: JSON.stringify({ summary: 'The obsolete topic.', keywords: ['First'] }) });
  await services.awaitIdle();
  const detail = services.chapters.get(chapter.chapter.id);
  assert.equal(detail.chapter.briefSummary, 'The current topic.');
  assert.deepEqual(detail.chapter.briefKeywords, ['Second']);
});

test('a failed brief generation after a script edit retains the previous saved brief', async t => {
  let failGeneration = false;
  const { services } = await fixture(t, true, {
    generateBrief: async () => {
      if (failGeneration) throw Object.assign(new Error('quota failure'), { category: 'quota' });
      return { rawText: JSON.stringify({ summary: 'The saved context.', keywords: ['First'] }) };
    },
  });
  const initial = services.chapters.create({ title: 'Brief retention', script: 'First topic.' });
  await services.awaitIdle();
  failGeneration = true;
  await services.chapters.update(initial.chapter.id, { script: 'Second topic.' });
  await services.awaitIdle();
  const detail = services.chapters.get(initial.chapter.id);
  assert.equal(detail.chapter.briefStatus, 'failed');
  assert.equal(detail.chapter.briefError, 'quota');
  assert.equal(detail.chapter.briefSummary, 'The saved context.');
  assert.deepEqual(detail.chapter.briefKeywords, ['First']);
});

test('retranscription and comparison-write failures retain prior results and practice history', async t => {
  let behavior = 'success';
  const { services, save, db } = await fixture(t, true, {
    transcribe: async () => {
      if (behavior === 'quota') throw Object.assign(new Error('quota failure'), { category: 'quota' });
      return { text: behavior === 'different' ? 'unrelated recognition' : 'Hello world.' };
    },
  });
  const initial = services.chapters.create({ title: 'Failure retention', script: 'Hello world.' });
  await services.awaitIdle();
  const { recording } = await save(initial.chapter.id);
  await services.awaitIdle();
  const before = services.chapters.get(initial.chapter.id);
  assert.equal(before.comparison.chapterScore, 100);

  behavior = 'quota';
  services.recordings.retranscribe(recording.id);
  await services.awaitIdle();
  const failedTranscription = services.chapters.get(initial.chapter.id);
  assert.equal(failedTranscription.chapterRecording.transcribeStatus, 'failed');
  assert.equal(failedTranscription.chapterRecording.transcribeError, 'quota');
  assert.equal(failedTranscription.chapterRecording.transcript, 'Hello world.');
  assert.deepEqual(failedTranscription.comparison, before.comparison);
  assert.deepEqual(failedTranscription.practiceLog, before.practiceLog);
  assert.equal(failedTranscription.items[0].score, 100);

  behavior = 'different';
  db.exec("CREATE TRIGGER fail_comparison_insert BEFORE INSERT ON comparison_results BEGIN SELECT RAISE(ABORT, 'comparison write fault'); END;");
  services.recordings.retranscribe(recording.id);
  await services.awaitIdle();
  const failedComparison = services.chapters.get(initial.chapter.id);
  assert.equal(failedComparison.chapterRecording.transcribeStatus, 'done');
  assert.equal(failedComparison.chapterRecording.transcript, 'unrelated recognition');
  assert.equal(failedComparison.chapterRecording.compareStatus, 'failed');
  assert.deepEqual(failedComparison.comparison, before.comparison);
  assert.deepEqual(failedComparison.practiceLog, before.practiceLog);
  const oldItem = { ...before.items[0], recording: null };
  const keptItem = { ...failedComparison.items[0], recording: null };
  assert.deepEqual(keptItem, oldItem);
});

test('oversized audio is saved for replay without invoking transcription', async t => {
  const { services, save } = await fixture(t, true, {
    transcribe: () => { throw new Error('Oversized audio must not be sent'); },
  });
  const chapter = services.chapters.create({ title: 'Large audio', script: 'Hello world.' });
  const { recording } = await save(chapter.chapter.id, null, Buffer.alloc(25 * 1024 * 1024 + 1));
  await services.awaitIdle();
  assert.equal(recording.transcribeStatus, 'failed');
  assert.equal(recording.transcribeError, 'too_large');
  assert.throws(() => services.recordings.retranscribe(recording.id), { code: 'AUDIO_TOO_LARGE' });
});

test('startup sweep removes orphan files and rows while retaining valid bytes and history', async t => {
  const { services, save, db, dataDir } = await fixture(t, true);
  const chapter = services.chapters.create({ title: 'Recovery', script: 'Hello world.' });
  await services.awaitIdle();
  const valid = await save(chapter.chapter.id);
  await services.awaitIdle();
  const missing = await save(chapter.chapter.id, chapter.items[0].id);
  await services.awaitIdle();
  const missingPath = services.recordings.audioPath(missing.recording.id).filePath;
  await rm(missingPath);
  await writeFile(path.join(dataDir, 'recordings', '.tmp-orphan.webm'), 'incomplete');
  await writeFile(path.join(dataDir, 'recordings', 'orphan.webm'), 'unused');
  db.prepare("UPDATE recordings SET transcribe_status='transcribing' WHERE id=?").run(valid.recording.id);
  db.prepare("UPDATE chapters SET brief_status='generating' WHERE id=?").run(chapter.chapter.id);
  const result = await sweep({ db, dataDir });
  assert.deepEqual(result, { removedFiles: 2, removedRows: 1 });
  const detail = services.chapters.get(chapter.chapter.id);
  assert.equal(detail.chapter.briefStatus, 'failed');
  assert.equal(detail.chapterRecording.transcribeStatus, 'failed');
  assert.equal(detail.items[0].recording, null);
  assert.equal(detail.practiceLog[0].recordingId, null);
  assert.equal((await readFile(services.recordings.audioPath(valid.recording.id).filePath)).toString(), 'test-audio');
  assert.equal((await readdir(path.join(dataDir, 'recordings'))).length, 1);
});

test('reopening the database retains chapter and recording metadata', async t => {
  const { services, db, dataDir, save } = await fixture(t, false);
  const chapter = services.chapters.create({ title: 'Persisted', script: 'Hello world.' });
  const { recording } = await save(chapter.chapter.id);
  const reopened = openDatabase(dataDir);
  t.after(() => reopened.close());
  assert.equal(reopened.prepare('SELECT title FROM chapters WHERE id=?').get(chapter.chapter.id).title, 'Persisted');
  assert.equal(reopened.prepare('SELECT size_bytes FROM recordings WHERE id=?').get(recording.id).size_bytes, 10);
  assert.equal(db.pragma('synchronous', { simple: true }), 2);
});

test('PDF tasks preserve paragraph boundaries and metadata while transcription receives only audio and brief', async t => {
  const calls = [];
  const { services, save } = await fixture(t, true, {
    transcribe: async args => { calls.push(args); return { text: 'Hello world. How are you?' }; },
  });
  const chapter = services.chapters.create({
    title: 'Podcast',
    inputMode: 'pdf',
    tasks: [
      { speaker: 'Lindsay', timestamp: '00:18', text: 'Hello world. How are you?' },
      { speaker: 'Michelle', timestamp: '00:42', text: 'I am doing well. Thank you for asking.' },
    ],
  });
  assert.equal(chapter.chapter.inputMode, 'pdf');
  assert.equal(chapter.items.length, 2, 'multi-sentence turns remain one task');
  assert.equal(chapter.items[0].compareText, 'Hello world. How are you?');
  assert.equal(chapter.items[0].speaker, 'Lindsay');
  assert.equal(chapter.items[0].timestamp, '00:18');
  assert.equal(chapter.progress.practicedCount, 0);
  await services.awaitIdle();
  await save(chapter.chapter.id, chapter.items[0].id);
  await services.awaitIdle();
  const detail = services.chapters.get(chapter.chapter.id);
  assert.equal(detail.items[0].passed, true);
  assert.equal(detail.items[0].practiced, true);
  assert.ok(detail.items[0].comparedAt);
  assert.equal(detail.items[1].practiced, false);
  assert.deepEqual(detail.progress, { totalCount: 2, practicedCount: 1, passedCount: 1 });
  assert.equal(detail.comparison, null, 'task practice does not require a chapter recording');
  assert.deepEqual(Object.keys(calls[0]).sort(), ['audio', 'brief', 'mimeType', 'settings']);
  assert.equal(calls[0].brief.summary, 'A conversation about greetings.');
  assert.equal(JSON.stringify(calls[0].brief).includes('Hello world'), false);
  assert.equal(JSON.stringify(calls[0].brief).includes('00:18'), false);
  assert.equal(detail.practiceLog[0].itemSpeaker, 'Lindsay');
  assert.equal(detail.practiceLog[0].itemTimestamp, '00:18');
  assert.equal(detail.practiceLog[0].itemText, 'Hello world. How are you?');
  const listed = services.chapters.list()[0];
  assert.equal(listed.inputMode, 'pdf');
  assert.equal(listed.practicedCount, 1);
  assert.equal(listed.passedCount, 1);
});

test('custom unsegmented text is one task and recorded but unrecognized tasks remain distinguishable from untouched tasks', async t => {
  const { services, save } = await fixture(t, false);
  const chapter = services.chapters.create({
    title: 'Custom speech', inputMode: 'custom',
    script: 'Hello world. How are you? I am doing well.',
  });
  assert.equal(chapter.items.length, 1);
  assert.equal(chapter.items[0].compareText, chapter.chapter.script);
  assert.equal(chapter.items[0].practiced, false);
  await save(chapter.chapter.id, chapter.items[0].id);
  const after = services.chapters.get(chapter.chapter.id);
  assert.equal(after.items[0].score, 0);
  assert.equal(after.items[0].comparedAt, null);
  assert.equal(after.items[0].practiced, true);
  assert.equal(after.progress.practicedCount, 1);
  assert.equal(services.chapters.list()[0].practicedCount, 1);
});

test('custom timestamped turns keep their labels and a zero match still counts as practiced', async t => {
  const { services, save } = await fixture(t, true, { transcribe: async () => ({ text: '' }) });
  const initial = services.chapters.create({
    title: 'Custom turns',
    script: '[00:18] Lindsay: Hello world. How are you?\n\n[00:42] Michelle: I am well. Thanks for asking.',
  });
  assert.equal(initial.items.length, 2);
  assert.deepEqual(initial.items.map(({ speaker, timestamp }) => ({ speaker, timestamp })), [
    { speaker: 'Lindsay', timestamp: '00:18' },
    { speaker: 'Michelle', timestamp: '00:42' },
  ]);
  assert.equal(initial.items[0].compareText, 'Hello world. How are you?');
  await services.awaitIdle();
  await save(initial.chapter.id, initial.items[0].id);
  await services.awaitIdle();
  const detail = services.chapters.get(initial.chapter.id);
  assert.equal(detail.items[0].score, 0);
  assert.equal(detail.items[0].passed, false);
  assert.equal(detail.items[0].practiced, true);
  assert.ok(detail.items[0].comparedAt);
  assert.equal(detail.items[1].practiced, false);
  assert.equal(detail.items[1].comparedAt, null);
  assert.deepEqual(detail.progress, { totalCount: 2, practicedCount: 1, passedCount: 0 });
});

test('PDF metadata edits rebuild tasks explicitly, unchanged content and titles keep recordings intact', async t => {
  const { services, save } = await fixture(t, false);
  const tasks = [{ speaker: 'Lindsay', timestamp: '00:18', text: 'Hello world. How are you?' }];
  const initial = services.chapters.create({ title: 'PDF edit', inputMode: 'pdf', tasks });
  const id = initial.chapter.id;
  const saved = await save(id, initial.items[0].id);
  const before = services.chapters.get(id);
  const same = await services.chapters.update(id, { title: 'Renamed', tasks });
  assert.equal(same.chapter.scriptVersion, before.chapter.scriptVersion);
  assert.equal(same.items[0].id, before.items[0].id);
  assert.equal(same.items[0].recording.id, saved.recording.id);
  const changed = await services.chapters.update(id, { tasks: [{ ...tasks[0], timestamp: '00:20' }] });
  assert.equal(changed.chapter.inputMode, 'pdf');
  assert.equal(changed.chapter.scriptVersion, before.chapter.scriptVersion + 1);
  assert.notEqual(changed.items[0].id, before.items[0].id);
  assert.equal(changed.items[0].timestamp, '00:20');
  assert.equal(changed.items[0].recording, null);
  await assert.rejects(services.chapters.update(id, { script: 'Bypass PDF task editing.' }), { code: 'VALIDATION_ERROR' });
  assert.throws(() => services.chapters.create({ title: 'Invalid', inputMode: 'legacy', script: 'Text.' }), { code: 'VALIDATION_ERROR' });
  assert.throws(() => services.chapters.create({ title: 'Empty PDF', inputMode: 'pdf', tasks: [] }), { code: 'VALIDATION_ERROR' });
});

test('manual briefs reject copied answers while preserving the saved topic and names', async t => {
  const { services } = await fixture(t, false);
  const initial = services.chapters.create({
    title: 'Brief guard', script: 'Thank you.\n\nTake a breath and try again.\n\nLindsay enjoys New York.',
  });
  const id = initial.chapter.id;
  services.briefs.update(id, { summary: 'A conversation about polite greetings.', keywords: ['Lindsay'] });
  const before = services.chapters.get(id).chapter;
  for (const [brief, rule] of [
    [{ summary: 'We discuss how to take a breath and try again.', keywords: ['Lindsay'] }, 'summary_copies_task'],
    [{ summary: 'A conversation about polite greetings.', keywords: ['THANK YOU'] }, 'keyword_copies_task'],
  ]) {
    assert.throws(() => services.briefs.update(id, brief), error => {
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.equal(error.field, 'brief');
      assert.equal(error.rule, rule);
      assert.doesNotMatch(error.message, /\p{Script=Han}/u);
      return true;
    });
    const after = services.chapters.get(id).chapter;
    assert.equal(after.briefSummary, before.briefSummary);
    assert.deepEqual(after.briefKeywords, before.briefKeywords);
    assert.equal(after.briefStatus, 'done');
  }
});

test('generated briefs that copy task answers fail without replacing an existing safe brief', async t => {
  let generated = { summary: 'A conversation about polite greetings.', keywords: ['Lindsay'] };
  const { services } = await fixture(t, true, {
    generateBrief: async () => ({ rawText: JSON.stringify(generated) }),
  });
  const initial = services.chapters.create({
    title: 'Generated brief guard',
    script: 'Thank you.\n\nWe can take a breath and try again before starting a conversation.\n\nLindsay enjoys New York.',
  });
  const id = initial.chapter.id;
  await services.awaitIdle();
  const saved = services.chapters.get(id).chapter;
  for (const copied of [
    { summary: 'The speakers say to take a breath and try again before speaking.', keywords: ['Lindsay'] },
    { summary: 'A conversation about polite greetings.', keywords: ['Thank you'] },
  ]) {
    generated = copied;
    services.briefs.regenerate(id);
    await services.awaitIdle();
    const after = services.chapters.get(id).chapter;
    assert.equal(after.briefStatus, 'failed');
    assert.equal(after.briefError, 'other');
    assert.equal(after.briefSummary, saved.briefSummary);
    assert.deepEqual(after.briefKeywords, saved.briefKeywords);
  }
});

test('recognition filters unsafe legacy brief fields locally and never forwards task answers to the provider', async t => {
  const calls = [];
  const { services, save, db } = await fixture(t, true, {
    transcribe: async args => { calls.push(args); return { text: 'Thank you.' }; },
  });
  const initial = services.chapters.create({
    title: 'Saved brief guard',
    script: 'Thank you.\n\nTake a breath before you start.\n\nLindsay enjoys New York.',
  });
  const id = initial.chapter.id;
  await services.awaitIdle();
  const copiedSummary = 'The speaker says take a breath before you start.';
  const savedKeywords = ['Thank you', 'Lindsay', 'New York'];
  db.prepare('UPDATE chapters SET brief_summary=?, brief_keywords=? WHERE id=?')
    .run(copiedSummary, JSON.stringify(savedKeywords), id);
  await save(id, initial.items[0].id);
  await services.awaitIdle();
  assert.deepEqual(calls[0].brief, { summary: '', keywords: ['Lindsay', 'New York'] });
  assert.deepEqual(Object.keys(calls[0]).sort(), ['audio', 'brief', 'mimeType', 'settings']);
  const afterFirst = services.chapters.get(id).chapter;
  assert.equal(afterFirst.briefSummary, copiedSummary, 'the request guard does not silently rewrite saved user data');
  assert.deepEqual(afterFirst.briefKeywords, savedKeywords);
  const safeSummary = 'A discussion about relaxation and greetings.';
  db.prepare('UPDATE chapters SET brief_summary=? WHERE id=?').run(safeSummary, id);
  await save(id, initial.items[1].id);
  await services.awaitIdle();
  assert.deepEqual(calls[1].brief, { summary: safeSummary, keywords: ['Lindsay', 'New York'] });
});

test('retranscribing a recording from an earlier script version omits background from the new content', async t => {
  const calls = [];
  const { services, save } = await fixture(t, true, {
    transcribe: async args => { calls.push(args); return { text: 'Hello world.' }; },
  });
  const initial = services.chapters.create({ title: 'Stale brief guard', script: 'Hello world.' });
  const id = initial.chapter.id;
  await services.awaitIdle();
  const { recording } = await save(id);
  await services.awaitIdle();
  await services.chapters.update(id, { script: 'A different topic belongs in the new task.' });
  await services.awaitIdle();
  services.recordings.retranscribe(recording.id);
  await services.awaitIdle();
  assert.deepEqual(calls[1].brief, { summary: '', keywords: [] });
  assert.equal(services.chapters.get(id).chapterRecording.compareStatus, 'stale');
});

test('a reviewed PDF context is persisted with its tasks without another brief generation request', async t => {
  let briefCalls = 0;
  const transcriptionCalls = [];
  const { services, save } = await fixture(t, true, {
    generateBrief: async () => { briefCalls++; throw new Error('A reviewed PDF already generated its context.'); },
    transcribe: async args => { transcriptionCalls.push(args); return { text: 'A complete dialogue paragraph.' }; },
  });
  const recognitionContext = 'A discussion about public transport.\n\nKey terms: Singapore, Lindsay';
  const result = services.chapters.create({
    inputMode: 'pdf', title: 'episode.pdf',
    tasks: [{ text: 'Lindsay describes public transport in Singapore. A complete dialogue paragraph.', speaker: 'Lindsay', timestamp: '00:18' }],
    recognitionContext,
  });
  await services.awaitIdle();
  assert.equal(briefCalls, 0);
  assert.equal(result.chapter.recognitionContext, recognitionContext);
  assert.equal(result.chapter.briefSummary, recognitionContext);
  assert.deepEqual(result.chapter.briefKeywords, []);
  assert.equal(result.chapter.briefStatus, 'done');
  await save(result.chapter.id, result.items[0].id);
  await services.awaitIdle();
  assert.deepEqual(transcriptionCalls[0].brief, { summary: recognitionContext, keywords: [] });
  assert.deepEqual(Object.keys(transcriptionCalls[0]).sort(), ['audio', 'brief', 'mimeType', 'settings']);
  assert.equal(JSON.stringify(transcriptionCalls[0].brief).includes('dialogue paragraph'), false);
});

test('invalid initial recognition context is rejected before any chapter or provider side effect', async t => {
  let calls = 0;
  const { services } = await fixture(t, true, {
    generateBrief: async () => { calls++; return { rawText: '{}' }; },
  });
  const payload = {
    inputMode: 'pdf', title: 'episode.pdf',
    tasks: [{ text: 'Take a breath before you start speaking.', speaker: 'Host', timestamp: '00:18' }],
  };
  for (const [recognitionContext, rule] of [
    ['topic '.repeat(301), 'context_words'],
    ['A note: take a breath before you start speaking.', 'summary_copies_task'],
  ]) {
    assert.throws(() => services.chapters.create({ ...payload, recognitionContext }),
      error => error.code === 'VALIDATION_ERROR' && error.rule === rule && error.field === 'brief');
    assert.equal(services.chapters.list().length, 0);
  }
  assert.equal(calls, 0);
});

test('the one-field context editor saves 300 words and preserves the previous note after invalid edits', async t => {
  const { services } = await fixture(t, false);
  const initial = services.chapters.create({
    title: 'A local chapter', script: 'A distinct practice sentence.', recognitionContext: '',
  });
  assert.equal(initial.chapter.briefStatus, 'done');
  const recognitionContext = 'topic '.repeat(300).trim();
  const saved = services.briefs.update(initial.chapter.id, { recognitionContext });
  assert.equal(saved.chapter.recognitionContext, recognitionContext);
  assert.deepEqual(saved.chapter.briefKeywords, []);
  assert.throws(() => services.briefs.update(initial.chapter.id, {
    recognitionContext: `${recognitionContext} excess`,
  }), error => error.rule === 'context_words');
  assert.equal(services.chapters.get(initial.chapter.id).chapter.recognitionContext, recognitionContext);
});

test('automatic context generation and regeneration use the same bounded field', async t => {
  let generated = 'A note about travel.\n\nKey terms: Singapore, Lindsay';
  const { services } = await fixture(t, true, {
    generateBrief: async () => ({ rawText: JSON.stringify({ recognitionContext: generated }) }),
  });
  const initial = services.chapters.create({ title: 'Travel', script: 'Lindsay plans a visit to Singapore next summer.' });
  await services.awaitIdle();
  assert.equal(services.chapters.get(initial.chapter.id).chapter.recognitionContext, generated);
  generated = 'topic '.repeat(450);
  services.briefs.regenerate(initial.chapter.id);
  await services.awaitIdle();
  const chapter = services.chapters.get(initial.chapter.id).chapter;
  assert.equal(chapter.recognitionContext.split(/\s+/u).length, 300);
  assert.deepEqual(chapter.briefKeywords, []);
  assert.equal(chapter.briefStatus, 'done');
});

test('long-source generation rejects a tiny note once and preserves saved or manually shortened context', async t => {
  let generated = 'context '.repeat(60);
  let calls = 0;
  const { services } = await fixture(t, true, {
    generateBrief: async () => {
      calls++;
      return { rawText: JSON.stringify({ recognitionContext: generated }) };
    },
  });
  const initial = services.chapters.create({
    title: 'Long discussion', script: 'source '.repeat(2300),
    recognitionContext: 'A safe saved note.',
  });
  await services.awaitIdle();
  assert.equal(calls, 0, 'supplied context has no minimum and does not trigger generation');
  services.briefs.regenerate(initial.chapter.id);
  await services.awaitIdle();
  let chapter = services.chapters.get(initial.chapter.id).chapter;
  assert.equal(calls, 1, 'too-short output must not trigger an automatic paid retry');
  assert.equal(chapter.briefStatus, 'failed');
  assert.equal(chapter.briefError, 'other');
  assert.equal(chapter.recognitionContext, 'A safe saved note.');
  services.briefs.update(initial.chapter.id, { recognitionContext: 'Travel.' });
  assert.equal(services.chapters.get(initial.chapter.id).chapter.recognitionContext, 'Travel.');
  generated = 'context '.repeat(100);
  services.briefs.regenerate(initial.chapter.id);
  await services.awaitIdle();
  chapter = services.chapters.get(initial.chapter.id).chapter;
  assert.equal(calls, 2);
  assert.equal(chapter.briefStatus, 'done');
  assert.equal(chapter.recognitionContext.split(/\s+/u).length, 100);
});

test('automatic context and regeneration keep only literal source terms without replacing independent background prose', async t => {
  let calls = 0;
  const background = 'Topic: communication and interpersonal relationships.\nContext: Broad situational background for social understanding.';
  let generated = { recognitionContext: `${background}\nKey terms: tone; context; interpersonal relationships; cultural implications; tone context` };
  const { services } = await fixture(t, true, {
    generateBrief: async () => {
      calls++;
      return { rawText: JSON.stringify(generated) };
    },
  });
  const initial = services.chapters.create({
    title: 'Grounded vocabulary',
    script: 'Tone and context affect how a listener hears an answer. Cultural knowledge can matter in everyday exchanges.',
  });
  await services.awaitIdle();
  let chapter = services.chapters.get(initial.chapter.id).chapter;
  assert.equal(chapter.briefStatus, 'done');
  assert.equal(chapter.recognitionContext, `${background}\nKey terms: tone; context`);
  assert.equal(calls, 1, 'filtering unsupported generated terms never retries the provider');
  generated = { summary: background, keywords: ['tone', 'context', 'interpersonal', 'cultural implications'] };
  services.briefs.regenerate(initial.chapter.id);
  await services.awaitIdle();
  chapter = services.chapters.get(initial.chapter.id).chapter;
  assert.equal(chapter.briefStatus, 'done');
  assert.equal(chapter.briefSummary, background);
  assert.deepEqual(chapter.briefKeywords, ['tone', 'context']);
  assert.equal(calls, 2);
});

test('manual context and chapter creation reject invented terms without changing saved content or starting a provider', async t => {
  let calls = 0;
  const { services } = await fixture(t, true, {
    generateBrief: async () => { calls++; throw new Error('Manual context must not generate background'); },
  });
  const initial = services.chapters.create({
    title: 'Manual vocabulary',
    script: 'We use tone and context while responding to questions.',
    recognitionContext: 'Topic: social communication.\nKey terms: tone; context',
  });
  const bad = 'Topic: interpersonal relationships.\nKey terms: tone; interpersonal relationships';
  assert.throws(() => services.briefs.update(initial.chapter.id, { recognitionContext: bad }),
    error => error.code === 'VALIDATION_ERROR' && error.rule === 'keyword_not_in_source'
      && error.message.includes('interpersonal relationships'));
  assert.equal(services.chapters.get(initial.chapter.id).chapter.recognitionContext, initial.chapter.recognitionContext);
  assert.throws(() => services.chapters.create({
    inputMode: 'pdf', title: 'Invented terms',
    tasks: [{ text: 'We use tone and context while responding to questions.', speaker: 'Host', timestamp: '00:00' }],
    recognitionContext: bad,
  }), error => error.rule === 'keyword_not_in_source');
  assert.equal(services.chapters.list().length, 1);
  assert.equal(calls, 0);
});
