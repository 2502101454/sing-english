import { tokenize } from './normalizer.js';
import { alignWords } from './aligner.js';
import { sentenceScore, chapterScore } from './score.js';

export function compareChapter(items, transcript) {
  const wordsByItem = items.map((item) => tokenize(item.compareText));
  const source = wordsByItem.flat();
  const recognized = tokenize(transcript);
  const ownerBySource = wordsByItem.flatMap((words, index) => words.map(() => index));
  const pairs = alignWords(source, recognized);
  const matchedSource = new Set(pairs.map(([position]) => position));
  const matchedTranscript = new Set(pairs.map(([, position]) => position));
  const extrasByItem = items.map(() => []);
  // Attribute each unmatched transcript token once. An inter-anchor gap belongs
  // to the sentence of the next anchor; the tail belongs to the last anchor.
  // The original overlapping interval formula in design.md duplicated gaps.
  let nextPair = 0;
  for (let position = 0; position < recognized.length; position += 1) {
    if (matchedTranscript.has(position)) continue;
    while (nextPair < pairs.length && pairs[nextPair][1] < position) nextPair += 1;
    const anchor = pairs[nextPair] ?? pairs.at(-1);
    const owner = anchor ? ownerBySource[anchor[0]] : wordsByItem.findIndex((words) => words.length);
    if (owner >= 0) extrasByItem[owner].push(recognized[position]);
  }
  let offset = 0;
  const comparisons = items.map((item, index) => {
    const words = wordsByItem[index];
    const unmatchedWords = words.filter((_, position) => !matchedSource.has(offset + position));
    const matchedWords = words.length - unmatchedWords.length;
    offset += words.length;
    return {
      itemId: item.id, passed: unmatchedWords.length === 0,
      score: sentenceScore(matchedWords, words.length),
      totalWords: words.length, matchedWords, unmatchedWords,
      recognizedWords: words.length ? extrasByItem[index] : [],
    };
  });
  return {
    items: comparisons,
    chapterScore: chapterScore(comparisons.map((item) => ({
      matched: item.matchedWords, total: item.totalWords, passed: item.passed,
    }))),
    passedCount: comparisons.filter((item) => item.passed).length,
    totalCount: items.length,
  };
}

export function compareItem(item, transcript) {
  return compareChapter([item], transcript).items[0];
}
