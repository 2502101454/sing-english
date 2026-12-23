import { buildEquivalenceIndex } from './equivalenceTable.js';

const EQUIVALENCE_INDEX = buildEquivalenceIndex();
const PUNCTUATION = /\p{P}/u;
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

function dissect(token) {
  const characters = [...token];
  let start = 0;
  let end = characters.length;
  while (start < end && PUNCTUATION.test(characters[start])) start += 1;
  while (end > start && PUNCTUATION.test(characters[end - 1])) end -= 1;
  return {
    prefix: characters.slice(0, start).join(''),
    core: characters.slice(start, end).join(''),
    suffix: characters.slice(end).join(''),
  };
}

function splitBoundaryTokens(text) {
  const characters = [...text];
  const tokens = [];
  let word = '';
  const flush = () => { if (word) tokens.push(word); word = ''; };
  characters.forEach((character, index) => {
    const previousIsLetter = LETTER_OR_NUMBER.test(characters[index - 1] ?? '');
    const nextIsLetter = LETTER_OR_NUMBER.test(characters[index + 1] ?? '');
    const internalPunctuation = (character === "'" || character === '-') && previousIsLetter && nextIsLetter;
    // Leading apostrophes belong to table forms such as 'cause, 'em and 'til.
    const leadingApostrophe = character === "'" && !previousIsLetter && nextIsLetter;
    if (/\s/.test(character) || (PUNCTUATION.test(character) && !internalPunctuation && !leadingApostrophe)) {
      flush();
      tokens.push(character);
    } else {
      word += character;
    }
  });
  flush();
  return tokens;
}

function numberRunAllowed(words, position, length, index, plainGap) {
  if (!index.numberWords.has(words[position].core)) return true;
  let left = position;
  let right = position + length;
  while (left > 0 && plainGap(left - 1) && !words[left].prefix && !words[left - 1].suffix
    && index.numberWords.has(words[left - 1].core)) left -= 1;
  while (right < words.length && plainGap(right - 1) && !words[right - 1].suffix && !words[right].prefix
    && index.numberWords.has(words[right].core)) right += 1;
  const wholeRun = words.slice(left, right).map(({ core }) => core).join(' ');
  return index.map.has(wholeRun);
}

export function expandEquivalents(text, index = EQUIVALENCE_INDEX) {
  const tokens = splitBoundaryTokens(text);
  const words = [];
  const positions = [];
  tokens.forEach((token, position) => {
    if (token && !/^(?:\s+|\p{P}+)$/u.test(token)) {
      words.push(dissect(token));
      positions.push(position);
    }
  });
  const plainGap = (position) => tokens.slice(positions[position] + 1, positions[position + 1])
    .every((token) => /^\s+$/.test(token));
  for (let position = 0; position < words.length;) {
    let consumed = 1;
    for (let length = Math.min(index.maxWords, words.length - position); length >= 1; length -= 1) {
      const group = words.slice(position, position + length);
      if (group.some((word, k) => (k > 0 && word.prefix) || (k < length - 1 && word.suffix))) continue;
      if (length > 1 && group.slice(0, -1).some((_, k) => !plainGap(position + k))) continue;
      const key = group.map(({ core }) => core).join(' ');
      const apostropheKey = group[0].prefix.endsWith("'") ? `'${key}` : null;
      const matchingKey = apostropheKey && index.map.has(apostropheKey) ? apostropheKey : key;
      if (!index.map.has(matchingKey) || !numberRunAllowed(words, position, length, index, plainGap)) continue;
      let prefix = group[0].prefix;
      if (matchingKey === apostropheKey) prefix = prefix.slice(0, -1);
      tokens[positions[position]] = prefix + index.map.get(matchingKey) + group.at(-1).suffix;
      const lastPosition = positions[position + length - 1];
      for (let k = positions[position] + 1; k <= lastPosition; k += 1) tokens[k] = '';
      consumed = length;
      break;
    }
    position += consumed;
  }
  return tokens.join('');
}

export function stripPunctuation(text) {
  const characters = [...text];
  return characters.map((character, index) => {
    if (!PUNCTUATION.test(character)) return character;
    if ((character === "'" || character === '-')
      && LETTER_OR_NUMBER.test(characters[index - 1] ?? '')
      && LETTER_OR_NUMBER.test(characters[index + 1] ?? '')) return character;
    return ' ';
  }).join('');
}

export function normalize(text) {
  let value = String(text ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').toLowerCase();
  value = expandEquivalents(value);
  value = stripPunctuation(value).replace(/[\s\u00a0]+/g, ' ').trim();
  return LETTER_OR_NUMBER.test(value) ? value : '';
}

export function tokenize(text) {
  const value = normalize(text);
  return value ? value.split(' ') : [];
}
