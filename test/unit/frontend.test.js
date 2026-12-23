import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { escapeHtml, formatDuration, formatDate, parseRoute, sortChapters, filterItems, markUnmatched, validatePdfFile, providerMessage } from '../../public/lib/utils.js';
import { keywordLinesToList, validateBrief } from '../../public/lib/briefRules.js';
import { validateBrief as serverValidateBrief } from '../../src/core/briefText.js';
import { validatePdfUpload } from '../../src/core/validation.js';
import { render as home } from '../../public/views/home.js';
import {
  render as newChapter, hasCompletePdfCoverage, pdfReviewSource,
  pdfDraftStatus, pdfReviewBlocked, canKeepPreviousPdfDraft, canSendPdf, filenameTitle,
  inputDraftStatus, inputReviewBlocked, canSendInput,
} from '../../public/views/newChapter.js';
import { render as chapter } from '../../public/views/chapter.js';
import { render as retry } from '../../public/views/retry.js';
import { render as settings } from '../../public/views/settings.js';
import { request, uploadPdf, structurePdf, structureText, ServerUnreachableError } from '../../public/api.js';
import { blankInputs, chapterPayload, canAcceptInputResult, canAcceptPdfResult, inputSourceText, setInputSource, parseTasks, taskLabel, taskStatus, chooseContinueTask } from '../../public/lib/tasks.js';
import { sentenceText, recordingBlock, autoTranscribeControl, recordBlocked, manualTranscriptionBlocked } from '../../public/views/shared.js';

const baseState = {
  route: { name: 'chapter', chapterId: 1 },
  capabilities: true, recording: false, uploading: false, filter: 'all',
  detail: {
    chapter: { id: 1, inputMode: 'custom', title: 'My <chapter>', script: 'Hello hello world.', createdAt: '2026-11-19T01:00:00Z', briefSummary: '', briefKeywords: [], briefStatus: 'idle' },
    items: [{ id: 10, seq: 1, displayText: 'Hello hello world.', compareText: 'Hello hello world.', speaker: 'Lindsay', timestamp: '00:18', comparedAt: '2026-11-19T01:00:00Z', passed: false, score: 67, unmatchedWords: ['hello'], recognizedWords: [], recording: null }],
    chapterRecording: null, comparison: null, practiceLog: [], apiKeyConfigured: true,
  },
};
const clone = () => structuredClone(baseState);

test('PDF and Custom chapter and task views expose the same default-off recording switch', () => {
  for (const inputMode of ['pdf', 'custom']) {
    const state = clone();
    state.detail.chapter.inputMode = inputMode;
    for (const enabled of [undefined, false, true]) {
      state.detail.chapter.autoTranscribe = enabled;
      for (const html of [chapter(state), retry({ ...state, route: { name: 'retry', chapterId: 1, itemId: 10 } })]) {
        const control = html.match(/<input[^>]*id="auto-transcribe"[^>]*>/u)?.[0];
        assert.ok(control);
        assert.match(control, /type="checkbox" role="switch"/u);
        assert.equal(/\bchecked\b/u.test(control), enabled === true);
        assert.match(html, /Auto-transcribe recordings/u);
        assert.match(html, enabled ? /Previously saved recordings stay unsent/u : /Choose Send for transcription when you are ready/u);
      }
    }
  }
});

test('pending takes remain playable and visibly unevaluated without changing the saved comparison', () => {
  const state = clone();
  state.detail.items[0].recording = {
    id: 71, kind: 'item', durationMs: 2000, sizeBytes: 300,
    transcript: null, transcribeStatus: 'pending', compareStatus: 'none',
  };
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  const html = retry(state);
  assert.match(html, /Saved locally/u);
  assert.match(html, /Not sent for transcription\. This take has not been evaluated/u);
  assert.match(html, />Send for transcription<\/button>/u);
  assert.match(html, /Current result: <strong>Saved comparison<\/strong>/u);
  assert.match(html, /Text match 67%/u, 'existing judged results retain their separate source');
  assert.doesNotMatch(html, /Transcription failed|>Transcribed<\/span>/u);
  assert.equal(recordBlocked(state), false, 'an unsent take does not block another rehearsal');
  assert.doesNotMatch(html, /data-action="play" data-recording-id="71" disabled/u);
  assert.equal(manualTranscriptionBlocked(state.detail.items[0].recording, state), false);
});

test('manual send and preference controls enforce key, size and in-flight guards without blocking playback', () => {
  const state = clone();
  const recording = { id: 71, kind: 'item', durationMs: 2000, sizeBytes: 300, transcript: null, transcribeStatus: 'pending', compareStatus: 'none' };
  for (const field of ['recording', 'uploading', 'savingTranscriptionPreference']) {
    state[field] = true;
    assert.equal(manualTranscriptionBlocked(recording, state), true);
    assert.match(autoTranscribeControl(state), /data-auto-transcribe[^>]*disabled/u);
    state[field] = false;
  }
  state.detail.apiKeyConfigured = false;
  let html = recordingBlock(recording, state);
  assert.match(html, /data-action="retranscribe"[^>]*disabled/u);
  assert.match(html, /Set OPENAI_API_KEY/u);
  assert.doesNotMatch(html, /data-action="play" data-recording-id="71" disabled/u);
  assert.match(html, /Saved locally/u);
  state.detail.apiKeyConfigured = true;
  recording.sizeBytes = 25 * 1024 * 1024 + 1;
  html = recordingBlock(recording, state);
  assert.match(html, /data-action="retranscribe"[^>]*disabled/u);
  assert.match(html, /exceeds 25 MB/u);
  assert.doesNotMatch(html, /Transcription failed/u);
  recording.sizeBytes = 300;
  state.sendingRecordingIds = new Set([71]);
  assert.equal(recordBlocked(state), true);
  assert.match(recordingBlock(recording, state), /Sending for transcription/u);
  assert.match(autoTranscribeControl(state), /data-auto-transcribe[^>]*disabled/u);
  assert.doesNotMatch(recordingBlock(recording, state), /data-action="play" data-recording-id="71" disabled/u);
});

test('frontend formatting, keyword lines, routes, and escaping', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(61000), '01:01');
  assert.equal(formatDuration(1800000), '30:00');
  assert.match(formatDate('2026-11-19T01:00:00Z'), /Nov/u);
  assert.doesNotMatch(formatDate('2026-11-19T01:00:00Z'), /\p{Script=Han}/u);
  assert.deepEqual(keywordLinesToList('  New York \n\n Lindsay \r\n'), ['New York', 'Lindsay']);
  assert.deepEqual(parseRoute('#/chapters/12/items/5'), { name: 'retry', chapterId: 12, itemId: 5 });
  assert.deepEqual(parseRoute('#/chapters/12'), { name: 'chapter', chapterId: 12 });
  assert.equal(parseRoute('#/new').name, 'new');
  assert.equal(parseRoute('#/settings').name, 'settings');
  assert.equal(parseRoute('#/unknown').name, 'notFound');
  assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
});

// Feature: english-shadowing-trainer, Property 9: Chapter list order
test('chapter sorting groups practiced chapters first and orders each group', () => {
  fc.assert(fc.property(fc.array(fc.record({
    id: fc.nat(), title: fc.string(),
    createdAt: fc.integer({ min: 0, max: 1000 }).map((n) => new Date(n * 1000).toISOString()),
    lastPracticedAt: fc.option(fc.integer({ min: 0, max: 1000 }).map((n) => new Date(n * 1000).toISOString()), { nil: null }),
  })), (chapters) => {
    const sorted = sortChapters(chapters);
    assert.deepEqual(new Set(sorted), new Set(chapters));
    let unpracticed = false;
    for (let i = 0; i < sorted.length; i++) {
      if (!sorted[i].lastPracticedAt) unpracticed = true;
      else assert.equal(unpracticed, false);
      if (i > 0 && Boolean(sorted[i].lastPracticedAt) === Boolean(sorted[i - 1].lastPracticedAt)) {
        assert.ok((sorted[i - 1].lastPracticedAt ?? sorted[i - 1].createdAt) >= (sorted[i].lastPracticedAt ?? sorted[i].createdAt));
      }
    }
  }), { numRuns: 100 });
});

// Feature: english-shadowing-trainer, Property 24: Filtering preserves order and completeness
test('task filters preserve identity and distinguish unpracticed tasks from attempts', () => {
  fc.assert(fc.property(fc.array(fc.record({ passed: fc.boolean(), practiced: fc.boolean() })), fc.constantFrom('all', 'passed', 'failed', 'unpracticed'), (statuses, filter) => {
    const items = statuses.map((status, id) => ({ id, ...status }));
    const expected = items.filter((item) => filter === 'all' || (filter === 'passed' ? item.passed : filter === 'unpracticed' ? !item.practiced && !item.passed : !item.passed && item.practiced));
    assert.deepEqual(filterItems(items, filter), expected);
  }), { numRuns: 100 });
});

// Feature: english-shadowing-trainer, Property 23: Highlight consumes repeated words
test('word highlights consume a multiset and preserve the complete original display text', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom('hello', 'world', 'apple', 'coffee'), { minLength: 1, maxLength: 40 }), fc.nat(), (words, n) => {
    const missing = words.slice(0, n % (words.length + 1));
    const text = `${words.join(' ')}.`;
    const parts = markUnmatched(text, missing);
    assert.equal(parts.map((part) => part.word).join(''), text);
    assert.deepEqual(parts.filter((part) => part.unmatched).map((part) => part.word), missing);
  }), { numRuns: 100 });
  assert.deepEqual(markUnmatched('Hello hello.', ['hello']).filter((part) => part.unmatched).map((part) => part.word), ['Hello']);
  assert.deepEqual(markUnmatched('Host: Host is here.', ['host'], { skipSpeakerPrefix: true }).filter((part) => part.unmatched).map((part) => part.word), ['Host']);
  assert.equal(markUnmatched("I don't know.", ['not']).find((part) => part.word === "don't").unmatched, true);
  assert.deepEqual(markUnmatched('Twenty three people.', ['23']).filter((part) => part.unmatched).map((part) => part.word), ['Twenty three']);
  assert.deepEqual(markUnmatched('One two three.', ['one', 'two', 'three']).filter((part) => part.unmatched).map((part) => part.word), ['One', 'two', 'three']);
  assert.deepEqual(markUnmatched("Give 'em time.", ['them']).filter((part) => part.unmatched).map((part) => part.word), ["'em"]);
});

test('spoken colon phrases are highlighted while legacy speaker prefixes stay display-only', () => {
  const text = 'For example: take a breath.';
  assert.deepEqual(markUnmatched(text, ['for', 'example']).filter((part) => part.unmatched).map((part) => part.word), ['For', 'example']);
  const state = clone();
  state.detail.chapter.inputMode = 'pdf';
  state.detail.items[0] = { ...state.detail.items[0], displayText: text, compareText: text, unmatchedWords: ['for', 'example'] };
  const html = chapter(state);
  assert.match(html, /<mark class="unmatched">For<\/mark> <mark class="unmatched">example<\/mark>: take a breath\./u);
  assert.equal((html.match(/<mark class="unmatched">/gu) ?? []).length, 2);
  assert.equal(sentenceText({ displayText: 'Host: Host is here.', compareText: 'Host is here.', unmatchedWords: ['host'] }),
    'Host: <mark class="unmatched">Host</mark> is here.');
});

// Feature: english-shadowing-trainer, Property 29: PDF validation boundaries
test('browser PDF validation agrees with the server', () => {
  fc.assert(fc.property(fc.constantFrom('sample.pdf', 'SAMPLE.PDF', 'file.pdf.exe', 'file'), fc.constantFrom('application/pdf', '', 'text/plain'), fc.integer({ min: 0, max: 40 * 1024 * 1024 }), (name, type, size) => {
    const client = validatePdfFile({ name, type, size });
    const server = validatePdfUpload({ originalName: name, mimeType: type, sizeBytes: size });
    assert.equal(client.ok, server.ok);
    assert.equal(client.limit, server.limit);
  }), { numRuns: 100 });
  assert.equal(validatePdfFile({ name: 'x.pdf', type: 'application/pdf', size: 32 * 1024 * 1024 }).ok, true);
  assert.equal(validatePdfFile({ name: 'x.pdf', type: 'application/pdf', size: 32 * 1024 * 1024 + 1 }).limit, 'size');
});

test('browser and server Brief rules agree', () => {
  fc.assert(fc.property(fc.string(), fc.array(fc.string(), { maxLength: 43 }), (summary, keywords) => {
    const input = { summary, keywords };
    const client = validateBrief(input), server = serverValidateBrief(input);
    assert.equal(client.ok, server.ok);
    assert.equal(client.rule, server.rule);
    if (client.ok) assert.deepEqual(client.value, server.value);
  }), { numRuns: 100 });
  for (const input of [null, {}, { summary: 42 }, { summary: '', keywords: null }, { summary: '', keywords: [42] }, { summary: 'word '.repeat(301), keywords: null }, { summary: '', keywords: ['<name>', 42] }]) {
    assert.equal(validateBrief(input).rule, serverValidateBrief(input).rule);
  }
});

test('home, chapter, and retry views have useful empty states and safe HTML', () => {
  assert.match(home({ chapters: [] }), /Create your first chapter/u);
  const html = chapter(clone());
  assert.match(html, /My &lt;chapter&gt;/u);
  assert.match(html, /No task recording/u);
  assert.match(html, /No brief yet/u);
  assert.match(html, /No practice (?:log|history) yet/u);
  assert.equal((html.match(/<mark class="unmatched">/gu) ?? []).length, 1);
  assert.match(html, /1 \/ 1 tasks practiced/u);
  assert.match(html, /Task 01 · 00:18 · Lindsay/u);
  assert.doesNotMatch(html, /data-action="record"/u);
  const state = clone(); state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  assert.match(retry(state), /Task 01 · 00:18 · Lindsay/u);
  assert.match(retry(state), /No recording yet/u);
  assert.match(retry(state), /Start (?:practice|recording)/u);
  state.route.itemId = 999;
  assert.match(retry(state), /This task has changed/u);
});

test('new form PDF states preserve drafts, only extraction controls are disabled', () => {
  const state = { inputMode: 'pdf', inputDrafts: blankInputs(), pdfStatus: 'extracting' };
  state.inputDrafts.pdf = { title: 'My title', importId: 'preview-id', tasks: [{ text: 'My script. Several sentences stay together.', speaker: 'Lindsay', timestamp: '00:18' }] };
  const html = newChapter(state);
  assert.match(html, /Reading PDF/u);
  assert.match(html, /Reading all PDF pages.*Keep this page open/u);
  assert.match(html, /id="pdf-input"[^>]*disabled/u);
  assert.match(html, /type="submit" disabled/u);
  assert.match(html, /value="My title"/u);
  assert.match(html, />My script\. Several sentences stay together\.<\/textarea>/u);
  assert.doesNotMatch(html, /id="new-title"[^>]*disabled/u);
  const failed = newChapter({ ...state, pdfStatus: 'failed', formError: providerMessage({ code: 'API_KEY_MISSING' }) });
  assert.match(failed, /OPENAI_API_KEY/u);
  assert.match(failed, />My script\. Several sentences stay together\.<\/textarea>/u);
  assert.doesNotMatch(html, /id="new-script"/u);
  assert.doesNotMatch(html, /data-action="sample"/u);
  assert.match(html, /Your previous tasks are kept/u);
});

test('PDF review shows only verified complete page counts and keeps source labels escaped', () => {
  const draft = {
    title: 'A transcript', importId: 'verified-preview', sourceImportId: 'local-source', extractionText: 'Full text.', structuredText: 'Full text.', recognitionContext: 'Topic and names.',
    tasks: [
      { text: 'The beginning stays first.', speaker: 'Host', timestamp: '00:00' },
      { text: 'The end stays last.', speaker: 'Guest', timestamp: '12:55' },
    ],
    ...pdfReviewSource({ coverage: { pageCount: 8, processedPages: 8 }, extractionText: 'Full text.' }, 'episode <sample>.pdf'),
  };
  const html = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'done' });
  assert.match(html, /PDF ready/u);
  assert.match(html, /8 of 8 pages processed/u);
  assert.match(html, /episode &lt;sample&gt;\.pdf/u);
  assert.doesNotMatch(html, /<sample>/u);
  assert.match(html, /First task: Task 01 · 00:00 · Host/u);
  assert.match(html, /Last task: Task 02 · 12:55 · Guest/u);
  assert.match(html, /Review every task against your PDF for missing words/u);
  const legacy = { ...draft, coverage: undefined };
  assert.doesNotMatch(newChapter({ inputMode: 'pdf', inputDrafts: { pdf: legacy }, pdfStatus: 'done' }), /pages processed/u);
  assert.equal(hasCompletePdfCoverage(undefined), false);
  for (const coverage of [null, {}, { pageCount: 8, processedPages: 7 }, { pageCount: '8', processedPages: 8 }, { pageCount: 0, processedPages: 0 }]) {
    const unchanged = structuredClone(draft);
    assert.throws(() => Object.assign(unchanged, pdfReviewSource({ coverage }, 'replacement.pdf')), /not fully processed/u);
    assert.deepEqual(unchanged, draft, 'an incomplete replacement must leave the previous source and tasks intact');
    const incomplete = { ...draft, coverage };
    const invalidHtml = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: incomplete }, pdfStatus: 'done' });
    assert.doesNotMatch(invalidHtml, /PDF ready|pages processed/u);
    assert.match(invalidHtml, /type="submit" disabled/u);
  }
});

test('a failed replacement cannot silently create its previous PDF draft after mode or page changes', () => {
  const draft = {
    title: 'Previous transcript', importId: 'previous-preview', sourceImportId: 'previous-source', extractionText: 'Full text.', structuredText: 'Full text.', recognitionContext: 'Topic and names.',
    tasks: [{ text: 'Keep this corrected paragraph.', speaker: 'Host', timestamp: '00:00' }],
    ...pdfReviewSource({ coverage: { pageCount: 4, processedPages: 4 }, extractionText: 'Full text.' }, 'previous.pdf'),
    replacementFailed: true, failedFilename: 'replacement.pdf',
  };
  assert.equal(pdfDraftStatus(draft), 'failed', 'mode changes and returning to the page must retain the failure gate');
  assert.equal(pdfReviewBlocked(draft, 'done'), true, 'a stale done status cannot bypass the draft failure');
  assert.equal(canKeepPreviousPdfDraft(draft), true);
  const html = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'failed' });
  assert.match(html, /Previous source PDF: <strong>previous\.pdf/u);
  assert.match(html, /replacement\.pdf.*was not imported/u);
  assert.match(html, /Keep previous draft/u);
  assert.match(html, /type="submit" disabled/u);
  assert.doesNotMatch(html, /PDF ready/u);
  assert.match(html, /Keep this corrected paragraph/u);
  draft.replacementFailed = false;
  draft.failedFilename = '';
  const restoredStatus = pdfDraftStatus(draft);
  assert.equal(restoredStatus, 'done');
  assert.equal(pdfReviewBlocked(draft, restoredStatus), false);
  const restored = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: restoredStatus });
  assert.match(restored, /PDF ready/u);
  assert.doesNotMatch(restored, /type="submit" disabled/u);
});

test('full locally extracted PDF text stays editable, escaped, and is submitted for freshness checks', () => {
  const extractionText = '  Host 00:00\nOriginal first paragraph.\n\n</textarea><script>source data only</script>\nLast paragraph.  ';
  const draft = {
    title: 'Source text review', importId: 'preview-proof', sourceImportId: 'local-source', structuredText: extractionText, recognitionContext: 'A general topic.',
    tasks: [{ text: 'Original first paragraph.', speaker: 'Host', timestamp: '00:00' }],
    ...pdfReviewSource({ coverage: { pageCount: 8, processedPages: 8 }, extractionText }, 'transcript.pdf'),
  };
  assert.equal(draft.extractionText, extractionText, 'source whitespace and text must remain unchanged');
  const before = structuredClone(draft);
  const html = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'done' });
  assert.deepEqual(draft, before, 'rendering source text must not mutate the draft');
  assert.match(html, /id="pdf-extraction-text"[^>]*rows="18"/u);
  assert.doesNotMatch(html, /id="pdf-extraction-text"[^>]*readonly/u);
  assert.match(html, /data-action="pdf-send"/u);
  assert.match(html, /&lt;\/textarea&gt;&lt;script&gt;source data only&lt;\/script&gt;/u);
  assert.doesNotMatch(html, /<script>/u);
  assert.ok(html.indexOf('Extracted PDF text') < html.indexOf('Review paragraph tasks'));
  const payload = chapterPayload('pdf', draft);
  assert.equal(payload.ok, true);
  assert.equal(payload.value.extractionText, extractionText, 'the source text must accompany the successful Send token for a server freshness check');
  assert.deepEqual(payload.value.tasks, draft.tasks);
  const failed = { ...draft, replacementFailed: true, failedFilename: 'new.pdf' };
  assert.equal(pdfDraftStatus(failed), 'failed');
  assert.match(newChapter({ inputMode: 'pdf', inputDrafts: { pdf: failed }, pdfStatus: 'failed' }), /Extracted PDF text/u);
  assert.equal(failed.extractionText, extractionText, 'a failed replacement and route/mode status checks must keep the previous source text');
  for (const invalid of [null, '', '   ', 42, 'x'.repeat(50001)]) {
    assert.throws(() => Object.assign(failed, pdfReviewSource({ extractionText: invalid }, 'new.pdf')), /1 and 50,000 characters/u);
    assert.equal(failed.extractionText, extractionText);
  }
  const custom = newChapter({
    inputMode: 'custom', inputDrafts: { pdf: draft, custom: { title: 'Custom', script: 'Custom paragraph.' } },
  });
  assert.doesNotMatch(custom, /Extracted PDF text|source data only/u);
});

test('input modes keep their own source and require reviewed tasks and context before creation', () => {
  const inputs = blankInputs();
  inputs.custom.title = 'Custom dialogue';
  setInputSource('custom', inputs.custom, '[00:18] Lindsay: Hello there. This is a whole paragraph.\n\n[00:42] Michelle: Hello back. Keep this together too.');
  inputs.pdf = { title: 'Podcast PDF', importId: 'import-proof', sourceImportId: 'source-proof', extractionText: 'Full source.', structuredText: 'Full source.', recognitionContext: 'General context.', tasks: [{ text: 'First sentence. Second sentence.', speaker: 'Host', timestamp: '01:12' }] };
  const custom = newChapter({ inputMode: 'custom', inputDrafts: inputs });
  assert.match(custom, /id="custom-source-text"/u);
  assert.doesNotMatch(custom, /id="pdf-input"/u);
  assert.doesNotMatch(custom, /Review paragraph tasks|custom-task-preview/u);
  assert.match(custom, /data-action="custom-send"\s*>Send/u);
  assert.match(custom, /type="submit" disabled/u);
  assert.equal(chapterPayload('custom', inputs.custom).ok, false);
  Object.assign(inputs.custom, { importId: 'custom-proof', structuredText: inputs.custom.sourceText,
    tasks: parseTasks(inputs.custom.sourceText), recognitionContext: 'An informal conversation.' });
  const reviewed = newChapter({ inputMode: 'custom', inputDrafts: inputs, customStatus: 'done' });
  assert.match(reviewed, /Task 01 · 00:18 · Lindsay/u);
  assert.match(reviewed, /Task 02 · 00:42 · Michelle/u);
  assert.match(reviewed, /id="custom-text-0"/u);
  assert.doesNotMatch(reviewed, /type="submit" disabled/u);
  const customPayload = chapterPayload('custom', inputs.custom);
  assert.equal(customPayload.ok, true);
  assert.equal(customPayload.value.sourceText, inputs.custom.sourceText);
  assert.equal(customPayload.value.inputMode, 'custom');
  assert.equal(customPayload.value.importId, 'custom-proof');
  assert.equal(customPayload.value.tasks.length, 2);
  assert.equal(customPayload.value.recognitionContext, 'An informal conversation.');
  assert.equal('script' in customPayload.value, false);
  const pdfPayload = chapterPayload('pdf', inputs.pdf);
  assert.equal(pdfPayload.ok, true);
  assert.deepEqual(pdfPayload.value, { inputMode: 'pdf', importId: 'import-proof', title: 'Podcast PDF', tasks: inputs.pdf.tasks, sourceText: 'Full source.', extractionText: 'Full source.', recognitionContext: 'General context.' });
  assert.equal(chapterPayload('pdf', { ...inputs.pdf, importId: '' }).ok, false);
  assert.equal(chapterPayload('pdf', { ...inputs.pdf, tasks: [{ text: '  ' }] }).ok, false);
  const pdf = newChapter({ inputMode: 'pdf', inputDrafts: inputs });
  assert.match(pdf, /value="Podcast PDF"/u);
  assert.doesNotMatch(pdf, /value="Custom dialogue"/u);
  assert.doesNotMatch(pdf, /id="new-script"/u);
});

test('late PDF responses cannot overwrite another input mode or a newer request', () => {
  const requestContext = { routeVersion: 3, inputVersion: 5 };
  assert.equal(canAcceptPdfResult({ routeVersion: 3, inputVersion: 5, inputMode: 'pdf' }, requestContext), true);
  assert.equal(canAcceptPdfResult({ routeVersion: 3, inputVersion: 5, inputMode: 'custom' }, requestContext), false);
  assert.equal(canAcceptPdfResult({ routeVersion: 3, inputVersion: 6, inputMode: 'pdf' }, requestContext), false);
  assert.equal(canAcceptPdfResult({ routeVersion: 4, inputVersion: 5, inputMode: 'pdf' }, requestContext), false);
});

test('Custom text source edits invalidate generation and exact undo restores reviewed task edits', () => {
  const inputs = blankInputs(), draft = inputs.custom;
  draft.title = 'My conversation';
  const source = '  Host 00:00\nA complete first sentence. And a second one.\n\nGuest 00:12\nA second paragraph.  ';
  setInputSource('custom', draft, source);
  assert.equal(inputSourceText('custom', draft), source);
  assert.equal(inputDraftStatus('custom', draft), 'editable');
  assert.equal(canSendInput('custom', draft, 'editable'), true);
  assert.equal(inputReviewBlocked('custom', draft, 'editable'), true);
  assert.equal(chapterPayload('custom', draft).ok, false);
  Object.assign(draft, { importId: 'proof', structuredText: source, recognitionContext: 'A general conversation topic.',
    tasks: [{ text: 'A complete first sentence. And a second one.', speaker: 'Host', timestamp: '00:00' },
      { text: 'A second paragraph.', speaker: 'Guest', timestamp: '00:12' }] });
  draft.tasks[1].text = 'A user-corrected second paragraph.';
  assert.equal(inputDraftStatus('custom', draft), 'done');
  const payload = chapterPayload('custom', draft);
  assert.equal(payload.ok, true);
  assert.equal(payload.value.sourceText, source, 'preserve exact source whitespace for proof checks');
  assert.equal(payload.value.tasks[1].text, 'A user-corrected second paragraph.');
  setInputSource('custom', draft, `${source}\nA new paragraph.`);
  assert.equal(inputDraftStatus('custom', draft), 'editable');
  assert.equal(inputReviewBlocked('custom', draft, 'done'), true);
  assert.equal(chapterPayload('custom', draft).ok, false);
  setInputSource('custom', draft, source);
  assert.equal(inputDraftStatus('custom', draft), 'done');
  assert.equal(chapterPayload('custom', draft).ok, true);
  assert.equal(draft.tasks[1].text, 'A user-corrected second paragraph.');
  assert.equal(inputs.pdf.extractionText, '', 'Custom text edits must not touch the PDF draft');
  draft.editContext = true;
  assert.equal(canSendInput('custom', draft, 'done'), false);
  assert.equal(inputReviewBlocked('custom', draft, 'done'), true);
  assert.equal(chapterPayload('custom', draft).ok, false);
});

test('both input modes guard against stale, canceled, and cross-mode generation responses', () => {
  for (const inputMode of ['pdf', 'custom']) {
    const state = { inputMode, routeVersion: 2, inputVersion: 3 };
    const context = { ...state };
    assert.equal(canAcceptInputResult(state, context), true);
    assert.equal(canAcceptInputResult({ ...state, inputVersion: 4 }, context), false);
    assert.equal(canAcceptInputResult({ ...state, routeVersion: 3 }, context), false);
    assert.equal(canAcceptInputResult({ ...state, inputMode: inputMode === 'pdf' ? 'custom' : 'pdf' }, context), false);
  }
});

test('Custom text remains editable without a key but Send and Create stay unavailable', () => {
  const inputs = blankInputs();
  inputs.custom.title = 'Offline draft';
  setInputSource('custom', inputs.custom, '</textarea><script>stored as text</script>\n\nAnother paragraph.');
  const html = newChapter({ inputMode: 'custom', inputDrafts: inputs, customStatus: 'editable', apiKeyConfigured: false });
  assert.match(html, /data-action="custom-send" disabled/u);
  assert.match(html, /type="submit" disabled/u);
  assert.match(html, /Writing and editing text is available without an API key/u);
  assert.doesNotMatch(html, /id="custom-source-text"[^>]*disabled|<script>/u);
  assert.match(html, /&lt;script&gt;stored as text&lt;\/script&gt;/u);
});

test('task feedback labels, progress, and continuation do not invent scores for untouched tasks', () => {
  const state = clone();
  state.detail.items = [
    { id: 10, seq: 1, displayText: 'First sentence. Second sentence.', compareText: 'First sentence. Second sentence.', speaker: 'Host', timestamp: '00:18', passed: false, score: 0, unmatchedWords: [], recognizedWords: [], recording: null },
    { id: 11, seq: 2, displayText: 'Another whole paragraph.', compareText: 'Another whole paragraph.', speaker: 'Guest', timestamp: '00:42', passed: false, score: 0, unmatchedWords: [], recognizedWords: [], recording: { id: 23, durationMs: 2000, transcribeStatus: 'failed' } },
  ];
  assert.equal(taskStatus(state.detail.items[0]), 'Not practiced');
  assert.equal(taskStatus(state.detail.items[1]), 'Recorded');
  assert.equal(taskLabel(state.detail.items[0]), 'Task 01 · 00:18 · Host');
  assert.equal(chooseContinueTask(state.detail.items).id, 10);
  assert.equal(chooseContinueTask(state.detail.items, 11).id, 11);
  const html = chapter(state);
  assert.match(html, /1 \/ 2 tasks practiced/u);
  assert.match(html, /Not practiced/u);
  assert.doesNotMatch(html, /class="percent"/u);
  assert.doesNotMatch(html, /Chapter text match/u);
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  assert.match(retry(state), /Next task →/u);
  assert.doesNotMatch(retry(state), /Text match 0%/u);
  assert.match(retry(state), /First sentence\. Second sentence\./u);
  state.route.itemId = 11;
  assert.match(retry(state), /← Previous task/u);
  state.recording = true;
  assert.match(retry(state), /aria-disabled="true"/u);
});

test('PDF labels and editable task content escape user text', () => {
  const state = { inputMode: 'pdf', inputDrafts: blankInputs(), pdfStatus: 'done' };
  state.inputDrafts.pdf = { title: 'Safe', importId: 'preview', tasks: [{ text: '</textarea><script>alert(1)</script>', speaker: '<img onerror=alert(1)>', timestamp: '"><svg>' }] };
  const html = newChapter(state);
  assert.doesNotMatch(html, /<script>|<img |<svg>/u);
  assert.match(html, /&lt;\/textarea&gt;&lt;script&gt;/u);
  assert.match(html, /&lt;img onerror=alert\(1\)&gt;/u);
  const edit = clone();
  edit.detail.chapter.inputMode = 'pdf';
  edit.editChapter = true;
  edit.chapterDraft = { title: 'Safe', tasks: state.inputDrafts.pdf.tasks };
  assert.doesNotMatch(chapter(edit), /id="edit-script"/u);
  assert.match(chapter(edit), /id="edit-text-0"/u);
});

test('editing a PDF chapter shows its exact read-only source before editable tasks', () => {
  const state = clone();
  const source = '\n[00:18] Host: First line.\nWrapped line.\n\n</textarea><script>alert("source")</script>\n';
  state.detail.chapter.inputMode = 'pdf';
  state.detail.chapter.pdfSourceText = source;
  state.editChapter = true;
  state.chapterDraft = { title: 'Safe', tasks: [{ text: 'Edited task.', speaker: 'Host', timestamp: '00:18' }] };
  const html = chapter(state);
  const field = html.match(/<textarea[^>]*id="edit-pdf-source"[^>]*>[\s\S]*?<\/textarea>/u)?.[0];
  assert.ok(field);
  assert.match(field, /aria-label="PDF transcript text"/u);
  assert.match(field, /aria-describedby="edit-pdf-source-hint"/u);
  assert.match(field, /rows="14" readonly/u);
  assert.doesNotMatch(field, /\b(?:name|data-draft|disabled)=/u);
  assert.ok(field.endsWith(`>\n${escapeHtml(source)}</textarea>`));
  assert.doesNotMatch(field, /<script>/u);
  assert.match(html, /full text reviewed before tasks were generated/u);
  assert.ok(html.indexOf('id="edit-pdf-source"') < html.indexOf('id="edit-text-0"'));
  assert.match(html, />Edited task\.<\/textarea>/u);
  state.chapterDraft.tasks[0].text = 'A second edit.';
  assert.ok(chapter(state).includes(`>\n${escapeHtml(source)}</textarea>`));
  state.editChapter = false;
  assert.doesNotMatch(chapter(state), /id="edit-pdf-source"/u);
});

test('older PDF chapters show a labelled saved-transcript fallback without inventing extracted text', () => {
  const state = clone();
  state.detail.chapter.inputMode = 'pdf';
  state.detail.chapter.script = '[00:18] Host: Saved text.\n\nGuest: Another paragraph.';
  state.editChapter = true;
  state.chapterDraft = { title: 'Earlier PDF', tasks: [{ text: 'Saved text.', speaker: 'Host', timestamp: '00:18' }] };
  for (const pdfSourceText of [undefined, null, '']) {
    state.detail.chapter.pdfSourceText = pdfSourceText;
    const html = chapter(state);
    assert.match(html, /aria-label="Saved chapter transcript"/u);
    assert.match(html, /original extracted PDF text was not stored/u);
    assert.ok(html.includes(`>\n${escapeHtml(state.detail.chapter.script)}</textarea>`));
    assert.doesNotMatch(html, /full text reviewed before tasks were generated/u);
  }
  state.detail.chapter.pdfSourceText = 'A source '.repeat(150);
  assert.match(chapter(state), /1,350 characters/u);
  for (const mode of ['custom', 'legacy']) {
    state.detail.chapter.inputMode = mode;
    state.chapterDraft.script = 'Custom content.';
    const html = chapter(state);
    assert.doesNotMatch(html, /edit-pdf-source|PDF transcript text|Saved chapter transcript/u);
    if (mode === 'custom') {
      assert.doesNotMatch(html, /id="edit-script"/u);
      assert.match(html, /id="edit-text-0"/u);
    } else assert.match(html, /id="edit-script"/u);
  }
});

test('Custom and PDF chapter edit pages share the full saved Task editor', () => {
  for (const inputMode of ['custom', 'pdf']) {
    const state = clone();
    state.detail.chapter.inputMode = inputMode;
    state.detail.items = [
      { id: 41, seq: 1, displayText: 'An intentionally edited paragraph.\nAnother sentence.', speaker: 'Michelle', timestamp: '07:45' },
      { id: 42, seq: 2, displayText: '</textarea><script>alert("task")</script>', speaker: 'Unknown Speaker', timestamp: '07:45' },
    ];
    state.editChapter = true;
    state.chapterDraft = { title: 'Saved title', script: 'An obsolete script view.', tasks: state.detail.items.map(item => ({
      text: item.displayText, speaker: item.speaker, timestamp: item.timestamp,
    })) };
    const html = chapter(state);
    assert.match(html, /Review paragraph tasks <span class="count-pill">2<\/span>/u);
    for (const index of [0, 1]) {
      for (const field of ['text', 'speaker', 'timestamp']) assert.ok(html.includes(`id="edit-${field}-${index}"`));
    }
    assert.match(html, /Task 01 · 07:45 · Michelle/u);
    assert.match(html, /Task 02 · 07:45 · Unknown Speaker/u);
    assert.match(html, /An intentionally edited paragraph\.\nAnother sentence\./u);
    assert.match(html, /data-action="task-add" data-task-scope="edit"/u);
    assert.match(html, /data-action="task-remove" data-task-scope="edit"/u);
    assert.doesNotMatch(html, /id="edit-script"|<script>/u);
    assert.match(html, /&lt;\/textarea&gt;&lt;script&gt;/u);
    if (inputMode === 'custom') assert.doesNotMatch(html, /edit-pdf-source|Saved chapter transcript/u);
  }
});

test('Brief states and recording errors are visible without removing existing content', () => {
  const state = clone();
  state.detail.apiKeyConfigured = false;
  for (const [status, text] of [['generating', 'Generating brief'], ['failed', 'Brief generation failed'], ['no_api_key', 'API key not configured']]) {
    state.detail.chapter.briefStatus = status;
    assert.match(chapter(state), new RegExp(text, 'u'));
  }
  state.detail.chapterRecording = {
    id: 22, durationMs: 45000, sizeBytes: 30 * 1024 * 1024, transcript: '',
    transcribeStatus: 'failed', transcribeError: 'too_large', compareStatus: 'stale',
  };
  const html = chapter(state);
  assert.match(html, /30.0 MB. Limit: 25 MB/u);
  assert.match(html, /The text has changed/u);
  assert.match(html, /No words were recognized/u);
  assert.match(html, /Transcribe again/u);
});

test('a saved missing-key brief state reflects the current key configuration without generating a brief', () => {
  const state = clone();
  state.detail.chapter.briefStatus = 'no_api_key';
  state.detail.apiKeyConfigured = false;
  assert.match(chapter(state), /API key not configured\. Set OPENAI_API_KEY/u);
  state.detail.apiKeyConfigured = true;
  const html = chapter(state);
  assert.match(html, /No brief has been generated for this chapter yet\. Click Regenerate to create one\./u);
  assert.doesNotMatch(html, /API key not configured/u);
  assert.match(html, /data-action="brief-regenerate"\s*>Regenerate<\/button>/u);
  assert.equal(state.detail.chapter.briefStatus, 'no_api_key');
});

test('recording disables every record/retry and playback control', () => {
  const state = clone(); state.recording = true;
  state.detail.items[0].recording = { id: 22, durationMs: 5000 };
  const html = chapter(state);
  assert.match(html, /data-action="play"[^>]*disabled/u);
  assert.match(html, /aria-disabled="true"/u);
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  assert.match(retry(state), /Stop recording/u);
  state.filter = 'passed';
  assert.match(chapter(state), /No tasks match this filter/u);
});
test('chapter transcription locks recording and retry controls', () => {
  const state = clone();
  state.detail.chapterRecording = { id: 22, durationMs: 3000, transcribeStatus: 'transcribing' };
  const html = chapter(state);
  assert.match(html, /Practice this task/u);
  assert.match(html, /aria-disabled="true"/u);
  assert.doesNotMatch(html, /data-action="play" data-recording-id="22"[^>]*disabled/u);
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  assert.match(retry(state), /data-action="record" disabled/u);
});
test('history includes failed sentence numbers and unplayable recordings keep a retry control', () => {
  const state = clone();
  state.detail.practiceLog = [{ type: 'chapter', createdAt: '2026-11-19T01:00:00Z', chapterScore: 50, passedCount: 1, totalCount: 3, failedItemSeqs: [2, 3] }];
  state.detail.items[0].recording = { id: 22, durationMs: 3000 };
  state.unplayableIds = new Set([22]);
  const html = chapter(state);
  assert.match(html, /tasks 2, 3/u);
  assert.match(html, /Playback failed · Retry/u);
});

test('settings shows every public field, errors carry useful configuration hints', () => {
  const html = settings({ settings: { apiKeyConfigured: true, transcribeModel: 'transcriber', transcribeUrl: 'https://example.com/audio', chatModel: 'chat', chatUrl: 'https://example.com/chat', port: 1234 } });
  for (const value of ['Configured', 'transcriber', 'https://example.com/audio', 'chat', 'https://example.com/chat', '1234', 'section (e)']) assert.ok(html.includes(value));
  assert.match(providerMessage({ category: 'other', hint: 'page_limit' }), /Split the PDF/u);
  assert.match(providerMessage({ category: 'other', hint: 'no_text' }), /No spoken transcript/u);
});

test('trusted PDF guidance remains specific without exposing provider text or hiding authentication errors', () => {
  const examples = [
    ['pdf_invalid', /valid, unlocked PDF/u],
    ['pdf_context_invalid', /recognition context was invalid/u],
    ['pdf_context_too_short', /recognition context was too short.*Click Send/u],
    ['pdf_page_limit', /1 and 100 pages/u],
    ['pdf_render', /rerun the Finch setup script/u],
    ['pdf_timeout', /took too long/u],
    ['pdf_incomplete', /No partial task list was accepted/u],
    ['pdf_truncated', /shortened result/u],
    ['pdf_too_long', /50,000 characters/u],
    ['no_text', /No spoken transcript/u],
  ];
  for (const [hint, expected] of examples) {
    const message = providerMessage({ code: 'PROVIDER_ERROR', category: 'other', hint, message: 'Private upstream payload <script>must not appear</script>' });
    assert.match(message, expected);
    assert.doesNotMatch(message, /Private upstream|<script>|\p{Script=Han}/u);
  }
  assert.doesNotMatch(providerMessage({ category: 'other', hint: 'no_text' }), /scanned pages|images only/u);
  assert.match(providerMessage({ category: 'auth', hint: 'pdf_incomplete' }), /Authentication failed/u);
  assert.match(providerMessage({ category: 'quota', hint: 'pdf_invalid' }), /Quota exceeded/u);
  assert.doesNotMatch(providerMessage({ category: 'other', hint: 'unknown', message: 'Private upstream payload' }), /Private upstream/u);
});

test('trusted Custom text guidance preserves actionable errors and authentication priority', () => {
  for (const [hint, expected] of [
    ['text_invalid', /Check the spoken text.*click Send/u],
    ['text_no_text', /No practice text.*full text is still available/u],
    ['text_incomplete', /No partial task list was accepted.*full text is still available/u],
    ['text_context_invalid', /recognition context was invalid.*Click Send/u],
    ['text_context_too_short', /recognition context was too short.*Click Send/u],
    ['text_truncated', /shortened result.*No partial task list/u],
    ['text_too_long', /50,000 characters/u],
    ['text_timeout', /took too long.*full text is still available/u],
  ]) {
    const message = providerMessage({ category: 'other', hint, message: 'Private upstream payload <script>hidden</script>' });
    assert.match(message, expected);
    assert.doesNotMatch(message, /Private upstream|<script>|\p{Script=Han}/u);
  }
  assert.match(providerMessage({ category: 'auth', hint: 'text_context_invalid' }), /Authentication failed/u);
  assert.match(providerMessage({ category: 'quota', hint: 'text_invalid' }), /Quota exceeded/u);
});

test('every view renders English interface text in empty, editing, loading, and error states', () => {
  const noHan = output => assert.doesNotMatch(output, /\p{Script=Han}/u);
  noHan(home({ chapters: [] }));
  noHan(home({ chapters: [{ id: 1, title: 'Sample chapter', itemCount: 4, passedCount: 0, chapterScore: null, lastPracticedAt: null, createdAt: '2026-11-19T01:00:00Z' }] }));
  for (const pdfStatus of ['idle', 'extracting', 'done', 'failed']) {
    const inputDrafts = blankInputs();
    inputDrafts.pdf = { title: 'Sample PDF', importId: 'preview', tasks: [{ text: 'Hello there. Another sentence.', speaker: 'Host', timestamp: '00:18' }] };
    inputDrafts.custom = { title: 'Sample text', script: '[00:18] Host: Hello there.\n\nGuest: Hi back.' };
    for (const inputMode of ['pdf', 'custom']) {
      noHan(newChapter({ inputMode, inputDrafts, pdfStatus, formError: providerMessage({ code: 'API_KEY_MISSING' }) }));
    }
  }
  for (const briefStatus of ['idle', 'generating', 'done', 'failed', 'no_api_key']) {
    const state = clone();
    state.detail.chapter.briefStatus = briefStatus;
    state.detail.chapter.briefError = 'auth';
    noHan(chapter(state));
    state.editBrief = true;
    state.briefDraft = { summary: 'A brief summary.', keywords: 'Lindsay' };
    state.briefError = validateBrief({ summary: 'word '.repeat(301), keywords: [] }).message;
    noHan(chapter(state));
  }
  const state = clone();
  state.editChapter = true;
  state.chapterDraft = { title: 'Sample', script: 'Hello.' };
  state.editError = 'Please enter a title.';
  noHan(chapter(state));
  state.editChapter = false;
  state.recording = true;
  state.route = { name: 'retry', chapterId: 1, itemId: 10 };
  noHan(retry(state));
  state.route.itemId = 999;
  noHan(retry(state));
  for (const apiKeyConfigured of [true, false]) {
    noHan(settings({ settings: { apiKeyConfigured, transcribeModel: 'transcriber', transcribeUrl: '/audio', chatModel: 'chat', chatUrl: '/chat', port: 3000 } }));
  }
  for (const category of ['auth', 'quota', 'network', 'other']) noHan(providerMessage({ category }));
  for (const input of [
    { summary: 'word '.repeat(301), keywords: [] },
    { summary: '', keywords: ['one two three four five'] },
    { summary: '', keywords: ['<name>'] },
    { summary: '', keywords: ['name', 'NAME'] },
  ]) noHan(validateBrief(input).message);
  for (const file of [
    { name: 'script.txt', type: 'text/plain', size: 1 },
    { name: 'script.pdf', type: 'text/plain', size: 1 },
    { name: 'script.pdf', type: 'application/pdf', size: 33 * 1024 * 1024 },
  ]) noHan(validatePdfFile(file).message);
});

test('API wrapper maps connection failures and timeout to ServerUnreachableError', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError('failed'); };
    await assert.rejects(request('/api/health'), ServerUnreachableError);
    globalThis.fetch = async (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    await assert.rejects(request('/api/health', { timeoutMs: 5 }), ServerUnreachableError);
    await assert.rejects(request('/api/health', { timeoutMs: 5, signal: new AbortController().signal }), ServerUnreachableError);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'BUSY', message: 'Processing.' } }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(request('/api/health'), (error) => error.code === 'BUSY' && error.status === 409);
  } finally { globalThis.fetch = original; }
});

test('PDF uploads allow the bounded full-document processing window without changing other request timeouts', async () => {
  const originalFetch = globalThis.fetch, originalTimer = globalThis.setTimeout;
  const delays = [];
  try {
    globalThis.setTimeout = (callback, delay, ...args) => {
      delays.push(delay);
      return originalTimer(callback, delay, ...args);
    };
    globalThis.fetch = async (url, options) => {
      if (url === '/api/pdf/extract') assert.ok(options.body instanceof FormData);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    await uploadPdf(new File(['%PDF-test-only'], 'episode.pdf', { type: 'application/pdf' }));
    await request('/api/health');
    assert.deepEqual(delays, [330000, 10000]);
    assert.match(new ServerUnreachableError().message, /bash sing-english-finch\.sh start/u);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalTimer;
  }
});

test('canceling a PDF upload aborts fetch and keeps stale cancellations out of the review UI', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let fetchAborts = 0;
    globalThis.fetch = (url, { signal }) => {
      assert.equal(url, '/api/pdf/extract');
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          fetchAborts += 1;
          reject(new Error('Canceled by the caller'));
        }, { once: true });
      });
    };
    for (const change of ['mode', 'route']) {
      const controller = new AbortController();
      const state = { inputMode: 'pdf', inputVersion: 3, routeVersion: 2 };
      const context = { inputVersion: 3, routeVersion: 2 };
      const pending = uploadPdf(new File(['%PDF-test-only'], 'episode.pdf', { type: 'application/pdf' }), { signal: controller.signal });
      if (change === 'mode') { state.inputMode = 'custom'; state.inputVersion += 1; }
      else state.routeVersion += 1;
      controller.abort();
      await assert.rejects(pending, error => error.name === 'AbortError' && !(error instanceof ServerUnreachableError));
      assert.equal(canAcceptPdfResult(state, context), false, 'a canceled stale request must not become a PDF failure message or overwrite its draft');
    }
    assert.equal(fetchAborts, 2);
    const alreadyCanceled = new AbortController();
    alreadyCanceled.abort();
    globalThis.fetch = () => { throw new Error('An already canceled request must not reach fetch'); };
    await assert.rejects(uploadPdf(new File(['%PDF-test-only'], 'episode.pdf'), { signal: alreadyCanceled.signal }),
      error => error.name === 'AbortError');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('local PDF extraction requires explicit Send and a successful current generation before creation', () => {
  const draft = { ...blankInputs().pdf, title: 'episode.pdf', sourceImportId: 'local-proof',
    ...pdfReviewSource({ extractionText: 'Host:\n(00:00)\nHello there.', coverage: { pageCount: 1, processedPages: 1 } }, 'episode.pdf') };
  assert.equal(filenameTitle('/safe/episode.pdf'), 'episode.pdf');
  assert.equal(filenameTitle('x'.repeat(130) + '.pdf').length, 100);
  assert.equal(pdfDraftStatus(draft), 'editable');
  assert.equal(canSendPdf(draft, 'editable'), true);
  assert.equal(chapterPayload('pdf', draft).ok, false);
  const local = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'editable', apiKeyConfigured: true });
  assert.match(local, /data-action="pdf-send"\s*>Send/u);
  assert.doesNotMatch(local, /Review paragraph tasks/u);
  assert.match(local, /type="submit" disabled/u);
  Object.assign(draft, { importId: 'generation-proof', structuredText: draft.extractionText,
    tasks: [{ text: 'Hello there.', speaker: 'Host', timestamp: '00:00' }], recognitionContext: 'A conversation topic.' });
  assert.equal(pdfDraftStatus(draft), 'done');
  assert.equal(chapterPayload('pdf', draft).ok, true);
  draft.extractionText += '\nA corrected paragraph.';
  assert.equal(pdfDraftStatus(draft), 'editable');
  assert.equal(chapterPayload('pdf', draft).ok, false, 'old generated tasks cannot be saved after source edits');
  assert.equal(pdfReviewBlocked(draft, 'done'), true, 'a stale status cannot bypass the source snapshot');
  assert.equal(canSendPdf(draft, 'structuring'), false);
  const changed = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'editable' });
  assert.match(changed, /type="submit" disabled/u);
  draft.extractionText = draft.structuredText;
  assert.equal(pdfDraftStatus(draft), 'done', 'undoing the edit restores the exact successful Send snapshot');
  assert.equal(chapterPayload('pdf', draft).ok, true);
  const restored = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: pdfDraftStatus(draft) });
  assert.doesNotMatch(restored, /type="submit" disabled/u);
});

test('one recognition context field permits edits and enforces the combined 300-word limit', () => {
  assert.equal(validateBrief({ recognitionContext: 'word '.repeat(300) }).ok, true);
  assert.equal(validateBrief({ recognitionContext: 'word '.repeat(301) }).ok, false);
  assert.equal(validateBrief({ recognitionContext: '' }).ok, true);
  const draft = { ...blankInputs().pdf, title: 'episode.pdf', sourceImportId: 'local', importId: 'generated',
    extractionText: 'Full source.', structuredText: 'Full source.', recognitionContext: 'Topic: travel.\nKey terms: London.',
    tasks: [{ text: 'Spoken words.', speaker: 'Host', timestamp: '00:00' }] };
  const ready = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'done' });
  assert.match(ready, /aria-label="Recognition context"[^>]*readonly/u);
  assert.match(ready, /data-action="pdf-context-edit"/u);
  draft.editContext = true; draft.contextDraft = '</textarea><script>source</script>';
  assert.equal(canSendPdf(draft, 'done'), false, 'save or cancel manual context edits before generating a replacement');
  const editing = newChapter({ inputMode: 'pdf', inputDrafts: { pdf: draft }, pdfStatus: 'done' });
  assert.match(editing, /data-pdf-context-draft/u);
  assert.doesNotMatch(editing, /<script>/u);
  assert.equal(chapterPayload('pdf', draft).ok, false, 'unsaved context edits must be saved or canceled');
  assert.match(editing, /data-action="pdf-send" disabled/u);
  draft.editContext = false;
  assert.equal(canSendPdf(draft, 'done'), true, 'sending is available again after saving or canceling context edits');
  const state = clone(); state.detail.chapter.recognitionContext = 'A topic and names.';
  assert.equal((chapter(state).match(/aria-label="Recognition context"/gu) ?? []).length, 1);
  state.editBrief = true; state.briefDraft = { recognitionContext: 'Edited topic.' };
  const chapterEditing = chapter(state);
  assert.equal((chapterEditing.match(/<textarea/gu) ?? []).length, 1);
  assert.doesNotMatch(chapterEditing, /brief-summary|brief-keywords/u);
});

test('only the explicit structure API sends the edited text for AI generation', async () => {
  const original = globalThis.fetch, calls = [];
  try {
    globalThis.fetch = async (url, options) => { calls.push({ url, options }); return new Response('{}'); };
    await uploadPdf(new File(['%PDF-fixture'], 'episode.pdf', { type: 'application/pdf' }));
    assert.deepEqual(calls.map(call => call.url), ['/api/pdf/extract']);
    await structurePdf({ importId: 'local-proof', extractionText: 'Edited\n\nfull source.' });
    assert.deepEqual(calls.map(call => call.url), ['/api/pdf/extract', '/api/pdf/structure']);
    assert.deepEqual(JSON.parse(calls[1].options.body), { importId: 'local-proof', extractionText: 'Edited\n\nfull source.' });
  } finally { globalThis.fetch = original; }
});

test('both input modes use the same explicit structure API with exact full text and bounded cancellation', async () => {
  const originalFetch = globalThis.fetch, originalTimer = globalThis.setTimeout, calls = [], delays = [];
  try {
    globalThis.setTimeout = (callback, delay, ...args) => {
      delays.push(delay);
      return originalTimer(callback, delay, ...args);
    };
    globalThis.fetch = async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      return new Response('{}');
    };
    for (const inputMode of ['pdf', 'custom']) {
      const sourceText = '  Host 00:18\nOne paragraph. Several sentences.\n\nAnother paragraph.  ';
      await structureText({ inputMode, sourceText, ...(inputMode === 'pdf' ? { importId: 'pdf-source' } : {}) });
      assert.deepEqual(calls.at(-1), { url: '/api/text/structure', body: { inputMode, sourceText, ...(inputMode === 'pdf' ? { importId: 'pdf-source' } : {}) } });
    }
    assert.deepEqual(delays, [330000, 330000]);
    let aborted = false;
    globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      aborted = true; reject(new Error('Canceled'));
    }, { once: true }));
    const controller = new AbortController();
    const pending = structureText({ inputMode: 'custom', sourceText: 'My draft.' }, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(aborted, true);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimer; }
});
