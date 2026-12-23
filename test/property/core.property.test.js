// Feature: english-shadowing-trainer, Properties 3, 6, 10–22 and 28.
import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { unicodeTextArbitrary, equivalenceArbitrary, scriptArbitrary, briefArbitrary, wordsArbitrary, wordArbitrary } from '../helpers/generators.js';
import { normalize, tokenize, expandEquivalents } from '../../src/core/normalizer.js';
import { EQUIVALENCE_ROWS, validateEquivalenceTable } from '../../src/core/equivalenceTable.js';
import { splitScript, referenceText } from '../../src/core/sentenceSplitter.js';
import { alignWords } from '../../src/core/aligner.js';
import { compareChapter, compareItem } from '../../src/core/comparator.js';
import { sentenceScore, chapterScore } from '../../src/core/score.js';
import { sanitizeBrief, validateBrief, countWords, formatRecognitionContext } from '../../src/core/briefText.js';
import { validateTitle, validateScript } from '../../src/core/validation.js';

const property = (title, arbitrary, assertion) => test(title, () => fc.assert(fc.property(arbitrary, assertion), { numRuns: 100 }));

// Feature: english-shadowing-trainer, Property 13: Normalizer 输出形态
property('Property 13: normalized Unicode output has consistent casing, punctuation and whitespace', unicodeTextArbitrary, (text) => {
  const normalized = normalize(text);
  assert.equal(normalized, normalized.toLowerCase());
  assert.equal(/[\u2018\u2019\u201c\u201d\t\n\r\u00a0]/.test(normalized), false);
  assert.equal(normalized, normalized.trim());
  assert.equal(normalized.includes('  '), false);
  const characters = [...normalized];
  characters.forEach((character, index) => {
    if (!/\p{P}/u.test(character)) return;
    assert.ok(character === "'" || character === '-');
    assert.match(characters[index - 1], /[\p{L}\p{N}]/u);
    assert.match(characters[index + 1], /[\p{L}\p{N}]/u);
  });
  if (!/[\p{L}\p{N}]/u.test(normalized)) assert.equal(normalized, '');
});

// Feature: english-shadowing-trainer, Property 14: Normalizer 幂等且确定
property('Property 14: normalization is deterministic and idempotent', unicodeTextArbitrary, (text) => {
  assert.equal(normalize(normalize(text)), normalize(text));
  assert.equal(normalize(text), normalize(text));
});

// Feature: english-shadowing-trainer, Property 15: 等价形式展开
property('Property 15: table forms normalize identically with casing, punctuation and whitespace', equivalenceArbitrary, ({ surface, canonical }) => {
  assert.deepEqual(tokenize(`alpha (${surface.toUpperCase().replaceAll(' ', '\t')}) bravo`), tokenize(`alpha ${canonical} bravo`));
  assert.equal(normalize(surface), normalize(canonical));
});

// Feature: english-shadowing-trainer, Property 28: Equivalence_Table 闭包与校验
property('Property 28: canonical forms are fixed, and table corruption is rejected', equivalenceArbitrary, (row) => {
  assert.equal(normalize(row.canonical), row.canonical);
  assert.equal(expandEquivalents(row.canonical), row.canonical);
  assert.equal(validateEquivalenceTable([...EQUIVALENCE_ROWS, row]).ok, false);
  assert.equal(validateEquivalenceTable([{ surface: row.surface.toUpperCase() + '!', canonical: row.canonical }]).ok, false);
  assert.equal(validateEquivalenceTable([{ ...row, canonical: row.canonical + ',' }]).ok, false);
});

// Feature: english-shadowing-trainer, Property 10: 切句输出结构
property('Property 10: script splitting produces contiguous, nonempty drafts', scriptArbitrary, (script) => {
  splitScript(script).forEach((item, index) => {
    assert.equal(item.seq, index + 1);
    assert.ok(item.displayText && item.compareText);
    assert.equal(item.displayText, item.displayText.trim());
    assert.equal(item.compareText, item.compareText.trim());
  });
});

// Feature: english-shadowing-trainer, Property 11: 切句 round-trip
property('Property 11: splitting does not lose, change or reorder retained script text', scriptArbitrary, (script) => {
  assert.equal(normalize(splitScript(script).map((item) => item.displayText).join(' ')), normalize(referenceText(script)));
});

// Feature: english-shadowing-trainer, Property 12: 缩写、小数与首字母处不切句
property('Property 12: abbreviations, decimals and initials do not split a line',
  fc.array(fc.constantFrom('Dr.', 'mr.', 'PROF.', 'etc.', 'e.g.', 'i.e.', '3.5', '42.01', 'J.', 'K.', 'U.S.', 'a.m.', 'alpha'), { minLength: 1, maxLength: 20 }),
  (parts) => {
    const line = parts.join(' ');
    assert.equal(splitScript(line).length, 1);
    assert.equal(splitScript(line)[0].displayText, line);
  });

function referenceLcsLength(a, b) {
  let previous = Array(b.length + 1).fill(0);
  for (const word of a) {
    const current = Array(b.length + 1).fill(0);
    b.forEach((other, index) => {
      current[index + 1] = word === other ? previous[index] + 1 : Math.max(previous[index + 1], current[index]);
    });
    previous = current;
  }
  return previous.at(-1);
}

// Feature: english-shadowing-trainer, Property 16: LCS 最优性与确定性
property('Property 16: alignment is ordered, optimal and deterministic', fc.tuple(wordsArbitrary, wordsArbitrary), ([a, b]) => {
  const pairs = alignWords(a, b);
  assert.equal(pairs.length, referenceLcsLength(a, b));
  assert.deepEqual(pairs, alignWords(a, b));
  pairs.forEach(([i, j], index) => {
    assert.equal(a[i], b[j]);
    if (index) assert.ok(i > pairs[index - 1][0] && j > pairs[index - 1][1]);
  });
});

test('Property 16: the transcript-index sequence is lexicographically earliest among optimal small alignments', () => {
  const tiny = fc.array(fc.constantFrom('a', 'b'), { maxLength: 7 });
  fc.assert(fc.property(tiny, tiny, (a, b) => {
    const length = referenceLcsLength(a, b);
    const sequences = [];
    function enumerate(i, j, selected) {
      if (selected.length === length) { sequences.push(selected); return; }
      for (let s = i; s < a.length; s += 1) {
        for (let t = j; t < b.length; t += 1) {
          if (a[s] === b[t]) enumerate(s + 1, t + 1, [...selected, t]);
        }
      }
    }
    enumerate(0, 0, []);
    sequences.sort((left, right) => {
      for (let i = 0; i < length; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
      return 0;
    });
    assert.deepEqual(alignWords(a, b).map(([, t]) => t), sequences[0] ?? []);
  }), { numRuns: 100 });
});

const itemsArbitrary = fc.array(fc.array(wordArbitrary, { maxLength: 12 }), { minLength: 1, maxLength: 8 })
  .map((sentences) => sentences.map((words, index) => ({ id: index + 1, compareText: words.join(' ') + '.' })));

// Feature: english-shadowing-trainer, Property 17: 完美 Transcript 全部通过
property('Property 17: perfect transcripts with retained sentence punctuation all pass', itemsArbitrary, (items) => {
  const result = compareChapter(items, items.map((item) => item.compareText.toUpperCase()).join(' '));
  assert.equal(result.chapterScore, 100);
  assert.equal(result.passedCount, items.length);
  for (const item of result.items) {
    assert.equal(item.passed, true);
    assert.equal(item.score, 100);
    assert.deepEqual(item.unmatchedWords, []);
  }
});

// Feature: english-shadowing-trainer, Property 18: 比对结果结构与归因
property('Property 18: comparisons account for source and transcript words without duplicate attribution', fc.tuple(itemsArbitrary, wordsArbitrary), ([items, words]) => {
  const transcript = words.join(' ');
  const result = compareChapter(items, transcript);
  assert.deepEqual(result.items.map((item) => item.itemId), items.map((item) => item.id));
  for (const item of result.items) {
    assert.equal(item.unmatchedWords.length + item.matchedWords, item.totalWords);
    assert.equal(item.score === 100, item.passed);
    if (!item.totalWords) {
      assert.equal(item.score, 100);
      assert.deepEqual(item.recognizedWords, []);
    }
  }
  const matched = result.items.reduce((sum, item) => sum + item.matchedWords, 0);
  const extras = result.items.flatMap((item) => item.recognizedWords);
  if (items.some((item) => tokenize(item.compareText).length)) assert.equal(extras.length + matched, tokenize(transcript).length);
  let position = 0;
  for (const extra of extras) {
    while (position < words.length && words[position] !== extra) position += 1;
    assert.ok(position < words.length);
    position += 1;
  }
});

// Feature: english-shadowing-trainer, Property 19: 多余单词不会降低总匹配数与章节分
// Per-sentence monotonicity is false for global LCS; core.test.js retains a counterexample.
property('Property 19: inserting speech cannot lower total matches or chapter score',
  fc.tuple(itemsArbitrary, wordsArbitrary, fc.array(wordArbitrary, { minLength: 1, maxLength: 5 }), fc.nat()),
  ([items, words, extras, seed]) => {
    const original = compareChapter(items, words.join(' '));
    const position = seed % (words.length + 1);
    const inserted = compareChapter(items, [...words.slice(0, position), ...extras, ...words.slice(position)].join(' '));
    assert.ok(inserted.chapterScore >= original.chapterScore);
    const sum = (result) => result.items.reduce((total, item) => total + item.matchedWords, 0);
    assert.ok(sum(inserted) >= sum(original));
  });

// Feature: english-shadowing-trainer, Property 20: Sentence_Score 公式不变量
property('Property 20: scores preserve pass/fail boundaries and rounding', fc.tuple(fc.integer({ min: 0, max: 500 }), fc.nat()), ([total, seed]) => {
  const matched = seed % (total + 1);
  const score = sentenceScore(matched, total);
  assert.ok(score >= 0 && score <= 100);
  assert.equal(score === 100, total === 0 || matched === total);
  assert.equal(score === 0, total > 0 && matched === 0);
  if (matched < total) assert.ok(sentenceScore(matched + 1, total) >= score);
});

// Feature: english-shadowing-trainer, Property 21: Chapter_Score 公式不变量
property('Property 21: chapter scores are weighted by words and keep pass boundaries',
  fc.array(fc.tuple(fc.integer({ min: 0, max: 50 }), fc.nat()), { maxLength: 20 }),
  (input) => {
    const items = input.map(([total, seed]) => {
      const matched = seed % (total + 1);
      return { matched, total, passed: matched === total };
    });
    const score = chapterScore(items);
    assert.ok(score >= 0 && score <= 100);
    assert.equal(score === 100, items.every((item) => item.passed));
    const total = items.reduce((sum, item) => sum + item.total, 0);
    const matched = items.reduce((sum, item) => sum + item.matched, 0);
    assert.equal(score === 0, total > 0 && matched === 0);
    if (score > 0 && score < 100) assert.equal(score, Math.max(1, Math.min(99, Math.round(100 * matched / total))));
  });

// Feature: english-shadowing-trainer, Property 22: 单句与整章比对一致
property('Property 22: item comparison shares chapter matching semantics', fc.tuple(wordsArbitrary, wordsArbitrary), ([source, recognized]) => {
  const item = { id: 1, compareText: source.join(' ') };
  assert.deepEqual(compareItem(item, recognized.join(' ')), compareChapter([item], recognized.join(' ')).items[0]);
});

// Feature: english-shadowing-trainer, Property 3: Brief 不变量与幂等性
property('Property 3: sanitized Briefs satisfy validation and are idempotent', briefArbitrary, (raw) => {
  const result = sanitizeBrief('```json\n' + JSON.stringify(raw) + '\n```');
  if (!result.ok) { assert.equal(result.reason, 'empty'); return; }
  assert.ok(countWords(formatRecognitionContext(result.brief)) <= 300);
  assert.ok(result.brief.keywords.length <= 40);
  assert.equal(validateBrief(result.brief).ok, true);
  assert.deepEqual(sanitizeBrief(JSON.stringify(result.brief)), result);
});

// Feature: english-shadowing-trainer, Property 6: 标题与 Script 校验边界
property('Property 6: title and script acceptance follows trimmed emptiness and exact length limits',
  fc.tuple(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 60_000 })),
  ([titleLength, scriptLength]) => {
    const title = '  ' + 'a'.repeat(titleLength) + '\n';
    assert.equal(validateTitle(title).ok, titleLength >= 1 && titleLength <= 100);
    if (titleLength >= 1 && titleLength <= 100) assert.equal(validateTitle(title).value, title.trim());
    const script = 'a'.repeat(scriptLength);
    assert.equal(validateScript(script).ok, scriptLength >= 1 && scriptLength <= 50_000);
  });
