import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { testServer } from '../helpers/testServer.js';
import { parseTasks, tasksToScript } from '../../src/core/taskParser.js';

const sourceText = '[00:18] Michelle: A complete opening paragraph. Keep both sentences.\n\n[00:18] Unknown Speaker: A short response.\n\n[00:42] Lindsay: The final original paragraph.';
const context = 'Topic: everyday conversation.';
const editableTasks = detail => detail.items.map(({ displayText, speaker, timestamp }) => ({
  text: displayText, speaker, timestamp,
}));

async function fixture(t, text = sourceText) {
  const calls = { structure: 0, brief: 0, transcribe: 0 };
  const env = await testServer(t, { autoTranscribe: true,
    key: 'fake-custom-edit-key',
    providers: {
      structureText: async ({ sourceText: text }) => {
        calls.structure++;
        return { tasks: parseTasks(text), recognitionContext: context };
      },
      generateBrief: async () => {
        calls.brief++;
        return { rawText: JSON.stringify({ recognitionContext: context }) };
      },
      transcribe: async () => {
        calls.transcribe++;
        return { text: parseTasks(text).map(task => task.text).join(' ') };
      },
    },
  });
  const review = await env.request('/api/text/structure', env.json('POST', {
    inputMode: 'custom', sourceText: text,
  }));
  assert.equal(review.status, 200);
  const created = await env.request('/api/chapters', env.json('POST', {
    ...review.body, title: 'Custom task editing',
  }));
  assert.equal(created.status, 201);
  await env.services.awaitIdle();
  assert.deepEqual(calls, { structure: 1, brief: 0, transcribe: 0 });
  return { ...env, calls, initial: created.body, chapterId: created.body.chapter.id };
}

async function upload(env, kind, { itemId, itemIds } = {}) {
  const query = new URLSearchParams({ kind, durationMs: '1500' });
  if (itemId) query.set('itemId', String(itemId));
  if (itemIds) query.set('itemIds', itemIds.join(','));
  const result = await env.request(`/api/chapters/${env.chapterId}/recordings?${query}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: `saved-${kind}-audio`,
  });
  assert.equal(result.status, 201);
  await env.services.awaitIdle();
  return result.body.recording;
}

test('Custom task edits save explicit text, labels, additions and removals and reopen in the same order', async t => {
  const env = await fixture(t);
  const tasks = [
    { text: 'The opening is edited. These sentences remain one task.', speaker: 'Edited Host', timestamp: '00:19' },
    { text: 'An added middle turn.', speaker: 'Unknown Speaker', timestamp: '00:19' },
    { text: env.initial.items[2].displayText, speaker: 'Lindsay', timestamp: '00:42' },
    { text: 'An added closing turn.', speaker: '', timestamp: '' },
  ];
  const changed = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', {
    title: 'Edited Custom chapter', tasks,
  }));
  assert.equal(changed.status, 200);
  await env.services.awaitIdle();
  const reopened = await env.request(`/api/chapters/${env.chapterId}`);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.chapter.title, 'Edited Custom chapter');
  assert.equal(reopened.body.chapter.inputMode, 'custom');
  assert.equal(reopened.body.chapter.scriptVersion, env.initial.chapter.scriptVersion + 1);
  assert.equal(reopened.body.chapter.script, tasksToScript(tasks));
  assert.deepEqual(editableTasks(reopened.body), tasks);
  assert.deepEqual(reopened.body.items.map(task => task.seq), [1, 2, 3, 4]);
  assert.equal(reopened.body.items.some(task => task.displayText === 'A short response.'), false);
  assert.equal(env.calls.structure, 1, 'explicit edits do not re-run task generation');
  assert.equal(env.calls.brief, 1, 'actual content edits use the existing background regeneration lifecycle');
});

test('Custom merge and split edits persist task boundaries even when serialized chapter text is unchanged', async t => {
  const text = 'First original paragraph.\n\nSecond original paragraph.';
  const env = await fixture(t, text);
  const initialIds = env.initial.items.map(task => task.id);
  const merged = [{ text, speaker: '', timestamp: '' }];
  const savedMerge = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', { tasks: merged }));
  assert.equal(savedMerge.status, 200);
  await env.services.awaitIdle();
  const afterMerge = (await env.request(`/api/chapters/${env.chapterId}`)).body;
  assert.equal(afterMerge.chapter.script, env.initial.chapter.script, 'the serialized text cannot reveal this boundary change');
  assert.equal(afterMerge.chapter.scriptVersion, env.initial.chapter.scriptVersion + 1);
  assert.deepEqual(editableTasks(afterMerge), merged);
  assert.equal(afterMerge.items.length, 1);
  assert.ok(!initialIds.includes(afterMerge.items[0].id));
  const split = editableTasks(env.initial);
  const savedSplit = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', { tasks: split }));
  assert.equal(savedSplit.status, 200);
  await env.services.awaitIdle();
  const afterSplit = (await env.request(`/api/chapters/${env.chapterId}`)).body;
  assert.equal(afterSplit.chapter.script, env.initial.chapter.script);
  assert.equal(afterSplit.chapter.scriptVersion, env.initial.chapter.scriptVersion + 2);
  assert.deepEqual(editableTasks(afterSplit), split);
  assert.deepEqual(afterSplit.items.map(task => task.seq), [1, 2]);
  assert.equal(env.calls.structure, 1, 'manual boundary edits never repeat Send');
  assert.equal(env.calls.brief, 2, 'each actual boundary change follows the existing background lifecycle');
});

test('Custom unchanged tasks and title-only edits preserve IDs, practice, recordings and background without model calls', async t => {
  const env = await fixture(t);
  await upload(env, 'chapter');
  await upload(env, 'item', { itemId: env.initial.items[0].id });
  await upload(env, 'batch', { itemIds: env.initial.items.slice(1).map(task => task.id) });
  // Earlier Custom chapters may retain inline labels rather than the current
  // canonical header layout, without changing any saved task.
  env.db.prepare('UPDATE chapters SET script=? WHERE id=?').run(sourceText, env.chapterId);
  const before = (await env.request(`/api/chapters/${env.chapterId}`)).body;
  assert.notEqual(before.chapter.script, tasksToScript(editableTasks(before)));
  const originalCalls = { ...env.calls };
  const originalFiles = (await readdir(path.join(env.dataDir, 'recordings'))).sort();
  const audio = new Map(await Promise.all(originalFiles.map(async filename => [
    filename, await readFile(path.join(env.dataDir, 'recordings', filename)),
  ])));
  for (const payload of [
    { title: 'Renamed Custom chapter' },
    { title: 'Renamed again', tasks: editableTasks(before) },
    { tasks: editableTasks(before) },
  ]) {
    const saved = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', payload));
    assert.equal(saved.status, 200);
    await env.services.awaitIdle();
    const reopened = (await env.request(`/api/chapters/${env.chapterId}`)).body;
    assert.equal(reopened.chapter.scriptVersion, before.chapter.scriptVersion);
    assert.equal(reopened.chapter.script, before.chapter.script);
    assert.equal(reopened.chapter.recognitionContext, before.chapter.recognitionContext);
    assert.deepEqual(reopened.items, before.items);
    assert.deepEqual(reopened.progress, before.progress);
    assert.deepEqual(reopened.chapterRecording, before.chapterRecording);
    assert.deepEqual(reopened.batchRecording, before.batchRecording);
    assert.deepEqual(reopened.comparison, before.comparison);
    assert.deepEqual(reopened.practiceLog, before.practiceLog);
    assert.deepEqual(env.calls, originalCalls);
    assert.deepEqual((await readdir(path.join(env.dataDir, 'recordings'))).sort(), originalFiles);
    for (const [filename, bytes] of audio) {
      assert.deepEqual(await readFile(path.join(env.dataDir, 'recordings', filename)), bytes);
    }
  }
});

test('invalid Custom task edits reject atomically before changing the title, tasks, practice or recordings', async t => {
  const env = await fixture(t);
  await upload(env, 'item', { itemId: env.initial.items[0].id });
  const before = (await env.request(`/api/chapters/${env.chapterId}`)).body;
  const originalCalls = { ...env.calls };
  const originalFiles = (await readdir(path.join(env.dataDir, 'recordings'))).sort();
  for (const tasks of [
    undefined, null, [], [{ text: '' }], [{ text: '...' }],
    [{ text: 'Valid text.', speaker: 'Host\nGuest' }],
    [{ text: 'Valid text.', timestamp: 123 }],
    [{ text: 'x'.repeat(50_001) }],
  ]) {
    // JSON.stringify omits undefined object values, so send a malformed list
    // explicitly for that case rather than turning it into a valid rename.
    const payload = { title: 'Must not be saved', tasks: tasks === undefined ? 'not a task list' : tasks };
    const rejected = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', payload));
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error.code, 'VALIDATION_ERROR');
    assert.equal(rejected.body.error.field, 'tasks');
    await env.services.awaitIdle();
    assert.deepEqual((await env.request(`/api/chapters/${env.chapterId}`)).body, before);
    assert.deepEqual(env.calls, originalCalls);
    assert.deepEqual((await readdir(path.join(env.dataDir, 'recordings'))).sort(), originalFiles);
  }
  const ambiguous = await env.request(`/api/chapters/${env.chapterId}`, env.json('PATCH', {
    title: 'Must not be saved', tasks: editableTasks(before), script: 'A conflicting replacement.',
  }));
  assert.equal(ambiguous.status, 400);
  assert.equal(ambiguous.body.error.code, 'VALIDATION_ERROR');
  await env.services.awaitIdle();
  assert.deepEqual((await env.request(`/api/chapters/${env.chapterId}`)).body, before);
  assert.deepEqual(env.calls, originalCalls);
  assert.deepEqual((await readdir(path.join(env.dataDir, 'recordings'))).sort(), originalFiles);
});
