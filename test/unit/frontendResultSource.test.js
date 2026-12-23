import test from 'node:test';
import assert from 'node:assert/strict';
import { taskRecordingSources } from '../../public/lib/recordingSources.js';
import { render as chapter } from '../../public/views/chapter.js';
import { render as retry } from '../../public/views/retry.js';

function makeState() {
  const items = [
    { id: 10, seq: 1, text: 'First paragraph.', displayText: 'First paragraph.', compareText: 'First paragraph.', speaker: 'Host', timestamp: '00:10' },
    { id: 11, seq: 2, text: 'Middle paragraph.', displayText: 'Middle paragraph.', compareText: 'Middle paragraph.', speaker: 'Guest', timestamp: '00:20' },
    { id: 12, seq: 3, text: 'Last paragraph.', displayText: 'Last paragraph.', compareText: 'Last paragraph.', speaker: 'Host', timestamp: '00:30' },
  ].map(item => ({ ...item, passed: false, score: 0, unmatchedWords: [], recognizedWords: [], resultSource: null }));
  items[0] = {
    ...items[0], passed: true, score: 100, comparedAt: '2026-12-12T00:00:00Z', batchRecordingId: 30,
    resultSource: { recordingId: 30, kind: 'batch' },
    recording: {
      id: 20, kind: 'item', durationMs: 2000, transcribeStatus: 'done',
      compareStatus: 'compared', transcript: 'Older individual words.',
    },
  };
  return {
    capabilities: true, recording: false, uploading: false, filter: 'all', selectedTaskIds: [],
    route: { name: 'chapter', chapterId: 1 },
    detail: {
      chapter: { id: 1, title: 'A conversation', inputMode: 'custom', scriptVersion: 2, createdAt: '2026-12-12T00:00:00Z', briefKeywords: [] },
      items, practiceLog: [], apiKeyConfigured: true, chapterRecording: null,
      batchRecording: {
        id: 30, kind: 'batch', scriptVersion: 2, itemIds: [10, 12], items: [items[0], items[2]],
        durationMs: 6000, transcribeStatus: 'done', compareStatus: 'compared',
        transcript: 'First paragraph. Last paragraph.',
      },
    },
  };
}

const firstCard = html => html.match(/<article class="sentence [\s\S]*?<\/article>/u)?.[0] ?? '';

test('task result source resolves by both kind and ID, with separate individual and shared recordings', () => {
  const { detail } = makeState();
  const item = detail.items[0];
  let result = taskRecordingSources(item, detail);
  assert.equal(result.recording.id, 30);
  assert.deepEqual(result.entries.map(entry => [entry.recording.id, entry.isResult]), [[30, true], [20, false]]);
  assert.equal(result.entries[0].href, '#/chapters/1/continuous?items=10,12');
  item.resultSource = { kind: 'item', recordingId: 20 };
  result = taskRecordingSources(item, detail);
  assert.deepEqual(result.entries.map(entry => [entry.recording.id, entry.isResult]), [[20, true], [30, false]]);
  detail.chapterRecording = { id: 40, kind: 'chapter', durationMs: 10000 };
  item.resultSource = { kind: 'chapter', recordingId: 40 };
  assert.equal(taskRecordingSources(item, detail).recording.id, 40);
  for (const source of [null, { kind: 'batch', recordingId: 20 }, { kind: 'item', recordingId: 999 }, { kind: 'unknown', recordingId: 30 }]) {
    item.resultSource = source;
    result = taskRecordingSources(item, detail);
    assert.equal(result.recording, null);
    assert.ok(result.entries.every(entry => !entry.isResult));
  }
});

test('chapter and retry associate the current batch score with the full shared audio, preserving older single audio', () => {
  const state = makeState();
  const card = firstCard(chapter(state));
  assert.match(card, /100%/u);
  assert.match(card, /Current result: <strong>Continuous reading<\/strong>/u);
  assert.match(card, /audio and transcript cover the full selected passage/u);
  assert.match(card, /Full continuous recording · Current result/u);
  assert.match(card, /Individual task recording/u);
  assert.match(card, /Open continuous reading →/u);
  assert.ok(card.indexOf('data-recording-id="30"') < card.indexOf('data-recording-id="20"'));
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  const html = retry(state);
  assert.match(html, /Text match 100%/u);
  assert.match(html, /View full continuous transcript/u);
  assert.match(html, /First paragraph\. Last paragraph\./u);
  assert.match(html, /View individual task transcript/u);
  assert.match(html, /Older individual words\./u);
  assert.match(html, /shared audio contains every selected task in order/u);
  assert.ok(html.indexOf('data-recording-id="30"') < html.indexOf('data-recording-id="20"'));
  assert.doesNotMatch(html, /\p{Script=Han}/u);
});

test('a later individual result keeps shared audio available without presenting it as the score source', () => {
  const state = makeState();
  state.detail.items[0] = { ...state.detail.items[0], passed: false, score: 0, resultSource: { kind: 'item', recordingId: 20 } };
  const card = firstCard(chapter(state));
  assert.match(card, /Current result: <strong>Individual task recording<\/strong>/u);
  assert.match(card, /Individual task recording · Current result/u);
  assert.doesNotMatch(card, /Full continuous recording · Current result/u);
  assert.ok(card.indexOf('data-recording-id="20"') < card.indexOf('data-recording-id="30"'));
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  const html = retry(state);
  assert.match(html, /Text match 0%/u);
  assert.ok(html.indexOf('Older individual words.') < html.indexOf('First paragraph. Last paragraph.'));
  assert.equal((html.match(/data-recording-id="20"/gu) ?? []).length, 2, 'one play and one retranscribe control');
});

test('deleted result audio never falls back to another recording or to an unselected batch', () => {
  const state = makeState();
  const item = state.detail.items[0];
  item.resultSource = null;
  item.batchRecordingId = null;
  item.recording = { ...item.recording, id: 21, transcribeStatus: 'transcribing', transcript: null };
  const card = firstCard(chapter(state));
  assert.match(card, /Current result: <strong>Saved comparison<\/strong>/u);
  assert.match(card, /recording for this result is no longer available/u);
  assert.doesNotMatch(card, /Full continuous recording|Individual task recording · Current result/u);
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  const html = retry(state);
  assert.match(html, /Text match 100%/u);
  assert.match(html, /Individual task recording/u);
  assert.match(html, /Transcribing\. Your recording is saved and ready to play/u);
  assert.match(html, /data-action="record" disabled/u);
  assert.doesNotMatch(html, /Current result recording|First paragraph\. Last paragraph\./u);
});

test('full-chapter sources are identified and stale selections never link to current task text', () => {
  const state = makeState();
  const item = state.detail.items[0];
  state.detail.chapterRecording = {
    id: 40, kind: 'chapter', durationMs: 10000, transcribeStatus: 'done',
    compareStatus: 'compared', transcript: 'The entire earlier chapter.',
  };
  item.resultSource = { kind: 'chapter', recordingId: 40 };
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  let html = retry(state);
  assert.match(html, /Current result: <strong>Full-chapter reading<\/strong>/u);
  assert.match(html, /View full-chapter transcript/u);
  assert.ok(html.indexOf('data-recording-id="40"') < html.indexOf('data-recording-id="20"'));
  item.resultSource = { kind: 'batch', recordingId: 30 };
  state.detail.batchRecording.scriptVersion = 1;
  html = retry(state);
  assert.match(html, /Full continuous recording/u);
  assert.doesNotMatch(html, /Open continuous reading/u);
});
