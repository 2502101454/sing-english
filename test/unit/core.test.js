import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { normalize, tokenize, expandEquivalents } from '../../src/core/normalizer.js';
import { EQUIVALENCE_ROWS, validateEquivalenceTable } from '../../src/core/equivalenceTable.js';
import { splitScript, referenceText, matchSpeakerTag } from '../../src/core/sentenceSplitter.js';
import { alignWords } from '../../src/core/aligner.js';
import { compareChapter, compareItem } from '../../src/core/comparator.js';
import { sentenceScore } from '../../src/core/score.js';
import { sanitizeBrief, validateBrief, countWords, normalizeKeywordLines } from '../../src/core/briefText.js';
import { validateTitle, validateScript, validatePdfUpload, MAX_PDF_BYTES } from '../../src/core/validation.js';

test('normalization covers supported forms and preserves unlisted spellings', () => {
  const cases = [
    ["I'm,", 'i am'], ['(twenty five)', '25'], ['one hundred twenty three', 'one hundred twenty three'],
    ['two hundred', 'two hundred'], ['twenty five thousand', 'twenty five thousand'],
    ["well-known o’clock", "well-known o'clock"], ["'cause 'em 'til", 'because them until'],
    ['COLOUR OK organisation', 'color okay organisation'], [' \t\n?!…', ''],
    ['One hundred.', '100'], ['twenty-five', '25'], ['two, hundred', '2 100'], ['', ''],
    ["I'm,hello", 'i am hello'], ["don't...know", 'do not know'], ['twenty,five', '20 5'],
  ];
  for (const [input, expected] of cases) assert.equal(normalize(input), expected);
  assert.equal(expandEquivalents('"i\'m,"'), '"i am,"');
});

test('all table rows are closed and canonical words remain fixed', () => {
  assert.deepEqual(validateEquivalenceTable(EQUIVALENCE_ROWS), { ok: true });
  for (const { surface, canonical } of EQUIVALENCE_ROWS) {
    assert.equal(normalize(surface), normalize(canonical), surface);
    assert.equal(normalize(canonical), canonical, canonical);
    for (const word of canonical.split(' ')) assert.equal(expandEquivalents(word), word);
  }
  const invalid = [
    [{ surface: 'cat', canonical: 'dog' }, { surface: 'cat', canonical: 'cat' }],
    [{ surface: 'A', canonical: 'a' }],
    [{ surface: 'a b c d', canonical: 'abc' }],
    [{ surface: 'a', canonical: 'b' }, { surface: 'b', canonical: 'c' }],
    [{ surface: 'a', canonical: "b's" }],
  ];
  for (const rows of invalid) assert.equal(validateEquivalenceTable(rows).ok, false);
});

test('splitting retains display text and removes speaker only from the first comparison', () => {
  assert.deepEqual(splitScript('Lindsay: Hi there! How are you?'), [
    { seq: 1, displayText: 'Lindsay: Hi there!', compareText: 'Hi there!' },
    { seq: 2, displayText: 'How are you?', compareText: 'How are you?' },
  ]);
  assert.deepEqual(splitScript('Lindsay:\nHello.'), [{ seq: 1, displayText: 'Hello.', compareText: 'Hello.' }]);
  assert.equal(matchSpeakerTag('Host 1: Hello.'), 'Host 1: ');
  assert.equal(matchSpeakerTag('a b c d: Hello.'), null);
  assert.equal(referenceText('\nLindsay:\nHello.\n\t'), 'Hello.');
  assert.equal(splitScript('He said "Stop." Then left.').length, 2);
  assert.equal(splitScript('Well... okay.').length, 2);
  assert.equal(splitScript('Dr. Smith arrived at 3.5 p.m.').length, 1);
  assert.equal(splitScript('J. K. Rowling lives in the U.K.').length, 1);
  assert.deepEqual(splitScript(' \n\t'), []);
});

test('matching handles omitted and repeated words, extra speech, order and score rounding', () => {
  const item = { id: 1, compareText: 'the the cat' };
  assert.deepEqual(compareItem(item, 'the cat').unmatchedWords, ['the']);
  assert.equal(compareItem({ id: 2, compareText: 'hello world' }, 'world hello').matchedWords, 1);
  assert.equal(compareItem(item, 'well the the cat again').score, 100);
  assert.deepEqual(compareItem(item, '').unmatchedWords, ['the', 'the', 'cat']);
  assert.equal(sentenceScore(1, 200), 1);
  assert.equal(sentenceScore(199, 200), 99);
  assert.equal(sentenceScore(1, 8), 13);
  assert.equal(compareItem({ id: 3, compareText: '?!' }, 'hello').score, 100);
  assert.equal(compareChapter([], '').chapterScore, 100);
});

test('unmatched recognized words are attributed once, in sentence order', () => {
  const result = compareChapter([
    { id: 1, compareText: 'hello' }, { id: 2, compareText: 'world' },
  ], 'before hello extra world after');
  assert.deepEqual(result.items.map((item) => item.recognizedWords), [['before'], ['extra', 'after']]);
});

test('global LCS insertion can move a repeated match between sentences', () => {
  const items = [{ id: 1, compareText: 'a.' }, { id: 2, compareText: 'a.' }];
  const original = compareChapter(items, 'a');
  const inserted = compareChapter(items, 'b a');
  assert.deepEqual(original.items.map((item) => item.score), [100, 0]);
  assert.deepEqual(inserted.items.map((item) => item.score), [0, 100]);
  assert.equal(original.chapterScore, inserted.chapterScore);
});

test('chapter scores are weighted by words and item comparisons share the same rules', () => {
  const items = [{ id: 1, compareText: 'alpha' }, { id: 2, compareText: 'bravo charlie delta' }];
  const result = compareChapter(items, 'alpha');
  assert.equal(result.chapterScore, 25);
  assert.equal(result.passedCount, 1);
  assert.deepEqual(compareItem(items[0], 'hello alpha'), compareChapter([items[0]], 'hello alpha').items[0]);
});

test('Brief sanitization parses fenced JSON and preserves the first spelling of valid keywords', () => {
  const sanitized = sanitizeBrief('```json\n{"summary":"  A podcast topic. ","keywords":["Lindsay","lindsay","<bad>","a\\nb","","All Ears English",42]}\n```');
  assert.deepEqual(sanitized, { ok: true, brief: { summary: 'A podcast topic.', keywords: ['Lindsay', 'All Ears English'] } });
  assert.equal(countWords(sanitizeBrief(JSON.stringify({ summary: 'word '.repeat(390), keywords: [] })).brief.summary), 300);
  assert.deepEqual(sanitizeBrief('not JSON'), { ok: false, reason: 'unparsable' });
  assert.deepEqual(sanitizeBrief('{}'), { ok: false, reason: 'empty' });
  assert.equal(sanitizeBrief('{"summary":"A brace } inside a string","keywords":[]} trailing').ok, true);
  assert.deepEqual(normalizeKeywordLines(' Lindsay \n\nAll Ears English\r\n'), ['Lindsay', 'All Ears English']);
});

test('Brief edits validate limits without silently fixing mistakes', () => {
  assert.deepEqual(validateBrief({ summary: '', keywords: [] }), { ok: true, value: { summary: '', keywords: [] } });
  assert.equal(validateBrief({ summary: 'a '.repeat(301), keywords: [] }).rule, 'summary_words');
  assert.equal(validateBrief({ summary: '', keywords: Array(41).fill('name') }).rule, 'keywords_count');
  assert.equal(validateBrief({ summary: '', keywords: ['a b c d e'] }).rule, 'keyword_words');
  assert.equal(validateBrief({ summary: '', keywords: ['<name>'] }).rule, 'keyword_chars');
  assert.equal(validateBrief({ summary: '', keywords: ['Name', 'name'] }).rule, 'keyword_duplicate');
  assert.equal(validateBrief({ summary: '', keywords: ['a\nb'] }).rule, 'keyword_chars');
});

test('title, script and PDF validation enforce exact boundaries', () => {
  assert.deepEqual(validateTitle('  A title  '), { ok: true, value: 'A title' });
  assert.equal(validateTitle('a'.repeat(100)).ok, true);
  assert.equal(validateTitle('a'.repeat(101)).ok, false);
  assert.equal(validateTitle('').ok, false);
  assert.equal(validateScript('a'.repeat(50_000)).ok, true);
  assert.equal(validateScript('a'.repeat(50_001)).ok, false);
  assert.equal(validateScript(' \n ').ok, false);
  assert.equal(validatePdfUpload({ originalName: 'chapter.PDF', mimeType: 'application/pdf', sizeBytes: MAX_PDF_BYTES }).ok, true);
  assert.equal(validatePdfUpload({ originalName: 'a.txt', mimeType: 'text/plain', sizeBytes: 1 }).limit, 'extension');
  assert.equal(validatePdfUpload({ originalName: 'a.pdf', mimeType: 'text/plain', sizeBytes: 1 }).limit, 'contentType');
  assert.equal(validatePdfUpload({ originalName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: MAX_PDF_BYTES + 1 }).limit, 'size');
});

test('splitter and aligner meet bounded desktop workload budgets', () => {
  let started = performance.now();
  splitScript('Dr. Smith is here. Hello there!\n'.repeat(3_500));
  assert.ok(performance.now() - started < 1_000, '100,000-character splitting should finish within one second');
  started = performance.now();
  assert.equal(alignWords(Array(9_000).fill('word'), Array(4_500).fill('word')).length, 4_500);
  assert.ok(performance.now() - started < 3_000, 'bounded LCS should finish within three seconds');
});
