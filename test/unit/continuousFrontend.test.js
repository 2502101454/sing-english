import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute } from '../../public/lib/utils.js';
import { orderedSelection, sameSelection, continuousHref, recordingRouteMatches,
  captureRecordingTarget, currentBatchRecording, reconcileSelection } from '../../public/lib/continuous.js';
import { render as chapter } from '../../public/views/chapter.js';
import { render as continuous } from '../../public/views/continuous.js';
import { recordBlocked } from '../../public/views/shared.js';
import { uploadRecording } from '../../public/api.js';

const item = (id, seq, text, more = {}) => ({
  id, seq, text, displayText: text, compareText: text, speaker: seq === 1 ? 'Lindsay' : 'Michelle',
  timestamp: `00:${String(seq * 10).padStart(2, '0')}`, passed: false, score: 0,
  unmatchedWords: [], recognizedWords: [], recording: null, ...more,
});
const items = [
  item(10, 1, 'First paragraph. Two complete sentences.'),
  item(11, 2, 'The skipped middle paragraph.', { passed: true }),
  item(12, 3, 'Last paragraph. Keep this whole too.'),
];
const makeState = () => ({
  capabilities: true, recording: false, uploading: false, selectedTaskIds: [12, 10], filter: 'all',
  route: { name: 'continuous', chapterId: 1, itemIds: [12, 10] },
  detail: {
    chapter: { id: 1, scriptVersion: 2, inputMode: 'custom', title: 'A conversation', createdAt: '2026-12-12T00:00:00Z', briefSummary: '', briefKeywords: [] },
    items: structuredClone(items), chapterRecording: null, batchRecording: null, comparison: null,
    practiceLog: [], apiKeyConfigured: true,
  },
});

test('continuous selection accepts skipped tasks and always follows chapter order', () => {
  assert.deepEqual(orderedSelection(items, [12, 10]).itemIds, [10, 12]);
  assert.equal(continuousHref(1, [10, 12]), '#/chapters/1/continuous?items=10,12');
  assert.deepEqual(parseRoute('#/chapters/1/continuous?items=12,10'), { name: 'continuous', chapterId: 1, itemIds: [12, 10] });
  for (const ids of [[], [10], [10, 10], [10, 99], [10, '12'], [-1, 10]]) assert.equal(orderedSelection(items, ids).ok, false);
  assert.deepEqual(parseRoute('#/chapters/1/continuous?items=10,bad').itemIds, []);
  assert.equal(sameSelection([10, 12], [12, 10]), true);
  assert.equal(sameSelection([10, 10], [10, 12]), false);
});

test('the captured recording target survives changes to the live selection', () => {
  const state = makeState();
  const target = captureRecordingTarget(state.detail, state.route);
  assert.deepEqual(target, { chapterId: 1, kind: 'batch', itemIds: [10, 12] });
  state.route.itemIds.splice(0, 2, 11, 12);
  state.selectedTaskIds = [11, 12];
  assert.deepEqual(target.itemIds, [10, 12]);
  assert.equal(recordingRouteMatches(target, state.route), false);
  assert.equal(recordingRouteMatches(target, { name: 'continuous', chapterId: 1, itemIds: [12, 10] }), true);
  assert.equal(recordingRouteMatches(target, { name: 'continuous', chapterId: 2, itemIds: [12, 10] }), false);
  assert.equal(recordingRouteMatches(target, { name: 'retry', chapterId: 1, itemId: 10 }), false);
  assert.deepEqual(captureRecordingTarget(state.detail, { name: 'retry', chapterId: 1, itemId: 10 }), { chapterId: 1, kind: 'item', itemId: 10 });
  assert.equal(captureRecordingTarget(state.detail, { name: 'continuous', itemIds: [10, 99] }), null);
});

test('selection clears after a content revision or chapter change but survives filtering and ordinary refresh', () => {
  const state = makeState();
  assert.deepEqual(reconcileSelection([12, 10, 99], state.detail.chapter, state.detail), [12, 10]);
  assert.deepEqual(reconcileSelection([10, 12], { ...state.detail.chapter, scriptVersion: 1 }, state.detail), []);
  assert.deepEqual(reconcileSelection([10, 12], { ...state.detail.chapter, id: 2 }, state.detail), []);
  state.filter = 'passed';
  state.route.name = 'chapter';
  const html = chapter(state);
  assert.match(html, /2 selected/u);
  assert.match(html, /Selected: tasks 1, 3\. Filters do not change your selection/u);
  assert.match(html, /continuous\?items=10,12/u);
  assert.doesNotMatch(html, /data-select-task="10"/u);
  assert.match(html, /data-select-task="11"/u);
  state.selectedTaskIds = [10];
  assert.match(chapter(state), /Select at least two tasks/u);
});

test('both chapter input modes expose the same checkbox and reading flow', () => {
  for (const inputMode of ['pdf', 'custom']) {
    const state = makeState();
    state.route.name = 'chapter';
    state.detail.chapter.inputMode = inputMode;
    const html = chapter(state);
    assert.match(html, /Select all tasks/u);
    assert.match(html, /Clear selection/u);
    assert.match(html, /data-select-task="10"[^>]*checked/u);
    assert.match(html, /data-select-task="12"[^>]*checked/u);
    assert.doesNotMatch(html, /data-select-task="11"[^>]*checked/u);
    assert.match(html, /Read selected tasks →/u);
  }
});

test('continuous reading shows only selected paragraphs and uses its own comparison snapshot', () => {
  const state = makeState();
  const untouched = continuous(state);
  assert.match(untouched, /First paragraph\. Two complete sentences\./u);
  assert.match(untouched, /Last paragraph\. Keep this whole too\./u);
  assert.doesNotMatch(untouched, /The skipped middle paragraph/u);
  assert.ok(untouched.indexOf('Task 01') < untouched.indexOf('Task 03'));
  assert.doesNotMatch(untouched, /Text match 0%/u);
  state.detail.items[0].passed = true;
  state.detail.items[0].score = 100;
  state.detail.batchRecording = {
    id: 30, kind: 'batch', scriptVersion: 2, itemIds: [10, 12], durationMs: 30000,
    transcribeStatus: 'done', compareStatus: 'compared', transcript: 'First paragraph.',
    comparison: { score: 20, passedCount: 0, totalCount: 2, items: [
      { itemId: 10, score: 40, passed: false, unmatchedWords: ['2'], recognizedWords: [] },
      { itemId: 12, score: 0, passed: false, unmatchedWords: ['last'], recognizedWords: [] },
    ] },
  };
  const html = continuous(state);
  assert.match(html, /Text match <strong>20%<\/strong>/u);
  assert.match(html, /0 \/ 2 tasks passed/u);
  assert.match(html, /Full continuous recording/u);
  assert.match(html, /<mark class="unmatched">Two<\/mark>/u);
  assert.match(html, /Needs practice/u);
  assert.doesNotMatch(html, /100%/u);
  assert.equal(currentBatchRecording(state.detail, [10, 11]), null);
  state.detail.batchRecording.scriptVersion = 1;
  assert.equal(currentBatchRecording(state.detail, [10, 12]), null);
  assert.doesNotMatch(continuous(state), /Text match <strong>20%<\/strong>/u);
});

test('recording, uploading, or batch transcription locks new recording controls', () => {
  const state = makeState();
  for (const field of ['recording', 'uploading']) {
    state[field] = true;
    assert.equal(recordBlocked(state), true);
    state[field] = false;
  }
  state.detail.batchRecording = { id: 30, scriptVersion: 2, itemIds: [10, 12], transcribeStatus: 'transcribing', durationMs: 2000 };
  assert.equal(recordBlocked(state), true);
  const html = continuous(state);
  assert.match(html, /data-action="record" disabled/u);
  assert.doesNotMatch(html, /data-action="play" data-recording-id="30"[^>]*disabled/u);
  state.recording = true;
  assert.match(continuous(state), /data-action="play" data-recording-id="30"[^>]*disabled/u);
});

test('shared batch audio is presented as a full passage rather than a task slice', () => {
  const state = makeState();
  state.route.name = 'chapter';
  state.detail.items[0].batchRecordingId = 30;
  state.detail.batchRecording = {
    id: 30, kind: 'batch', scriptVersion: 2, itemIds: [10, 12], items: [items[0], items[2]],
    durationMs: 30000, transcribeStatus: 'failed', compareStatus: 'none',
  };
  const html = chapter(state);
  assert.match(html, /Play full continuous recording/u);
  assert.match(html, /Latest continuous reading/u);
  assert.match(html, /Individual task recordings are kept separately/u);
  state.detail.items[0].recording = { id: 31, durationMs: 2000 };
  assert.match(chapter(state), /data-recording-id="31"/u);
});

test('continuous routes reject stale selections and escape user labels and text', () => {
  const state = makeState();
  state.route.itemIds = [10, 999];
  assert.match(continuous(state), /Choose your tasks again/u);
  assert.doesNotMatch(continuous(state), /data-action="record"/u);
  state.route.itemIds = [10, 12];
  state.detail.items[0].speaker = '<img onerror=alert(1)>';
  state.detail.items[0].displayText = '<script>danger</script>';
  state.detail.items[0].compareText = '<script>danger</script>';
  const html = continuous(state);
  assert.doesNotMatch(html, /<img |<script>/u);
  assert.match(html, /&lt;img onerror/u);
  assert.doesNotMatch(html, /\p{Script=Han}/u);
});

test('uploading a frozen batch target sends one raw audio request with selected IDs', async () => {
  const original = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ recording: { id: 40 } }), { status: 201 });
    };
    const data = { kind: 'batch', itemIds: [10, 12], durationMs: 4000, mimeType: 'audio/webm', blob: new Blob(['audio']) };
    await uploadRecording(1, data);
    assert.equal(calls.length, 1);
    const query = new URL(calls[0].url, 'http://localhost').searchParams;
    assert.equal(query.get('kind'), 'batch');
    assert.equal(query.get('itemIds'), '10,12');
    assert.equal(query.has('itemId'), false);
    assert.equal(query.get('durationMs'), '4000');
    assert.equal(calls[0].options.body, data.blob);
  } finally { globalThis.fetch = original; }
});
