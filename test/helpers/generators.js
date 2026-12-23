import fc from 'fast-check';
import { EQUIVALENCE_ROWS } from '../../src/core/equivalenceTable.js';

export const wordArbitrary = fc.constantFrom('alpha', 'bravo', 'charlie', 'delta', 'echo', 'cat', 'dog');
export const wordsArbitrary = fc.array(wordArbitrary, { maxLength: 40 });
export const unicodeTextArbitrary = fc.array(
  fc.oneof(
    fc.integer({ min: 0, max: 0x10ffff }).map((codepoint) => String.fromCodePoint(codepoint)),
    fc.constantFrom('I’m,', '“COLOUR”', '(twenty five)', 'one hundred twenty three', "'cause",
      "well-known", "o'clock", "I'm,hello", "don't...know", 'twenty,five', 'ÉCOLE', '\t', '\n', '\r', '\u00a0', '…', 'Hello!', 'a—b'),
  ),
  { maxLength: 30 },
).map((parts) => parts.join(' '));
export const equivalenceArbitrary = fc.constantFrom(...EQUIVALENCE_ROWS);
export const scriptArbitrary = fc.array(
  fc.oneof(
    fc.constantFrom('', ' ', '\t', 'Lindsay:', 'Host 1:'),
    fc.tuple(fc.constantFrom('', 'Lindsay: ', 'Host 1: '),
      fc.array(wordArbitrary, { minLength: 1, maxLength: 8 }),
      fc.constantFrom('.', '?', '!', '."', '.)', '')),
  ),
  { maxLength: 30 },
).map((lines) => lines.map((line) => Array.isArray(line) ? line[0] + line[1].join(' ') + line[2] : line).join('\n'));
export const briefArbitrary = fc.record({
  summary: fc.array(wordArbitrary, { maxLength: 90 }).map((words) => words.join(' ')),
  keywords: fc.array(fc.oneof(
    fc.constantFrom('', '<script>', 'All Ears English', 'all ears english', 'Lindsay', 'Aubrey', 'a\nb', 42),
    fc.array(wordArbitrary, { maxLength: 6 }).map((words) => words.join(' ')),
  ), { maxLength: 55 }),
});
