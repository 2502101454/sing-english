// Keep all supported textual equivalences in this file. No AI participates in matching.
const contractions = {
  "i'm": 'i am', "you're": 'you are', "we're": 'we are', "they're": 'they are',
  "he's": 'he is', "she's": 'she is', "it's": 'it is', "that's": 'that is',
  "there's": 'there is', "here's": 'here is', "what's": 'what is', "who's": 'who is',
  "where's": 'where is', "how's": 'how is', "when's": 'when is',
  "i've": 'i have', "you've": 'you have', "we've": 'we have', "they've": 'they have',
  "i'll": 'i will', "you'll": 'you will', "he'll": 'he will', "she'll": 'she will',
  "it'll": 'it will', "we'll": 'we will', "they'll": 'they will',
  "i'd": 'i would', "you'd": 'you would', "he'd": 'he would', "she'd": 'she would',
  "it'd": 'it would', "we'd": 'we would', "they'd": 'they would',
  "don't": 'do not', "doesn't": 'does not', "didn't": 'did not', "isn't": 'is not',
  "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not', "can't": 'cannot',
  "couldn't": 'could not', "won't": 'will not', "wouldn't": 'would not',
  "shouldn't": 'should not', "haven't": 'have not', "hasn't": 'has not',
  "hadn't": 'had not', "mustn't": 'must not', "needn't": 'need not',
  "let's": 'let us', gonna: 'going to', wanna: 'want to', gotta: 'got to',
  "'cause": 'because', kinda: 'kind of', lemme: 'let me', gimme: 'give me',
  "y'all": 'you all', "ain't": 'is not',
};
const spelling = {
  colour: 'color', favourite: 'favorite', realise: 'realize', realised: 'realized',
  centre: 'center', theatre: 'theater', travelling: 'traveling', honour: 'honor',
  neighbour: 'neighbor', organise: 'organize', programme: 'program', grey: 'gray',
};
const colloquial = {
  ok: 'okay', okay: 'okay', yep: 'yeah', ya: 'yeah', yeah: 'yeah',
  "'em": 'them', till: 'until', "'til": 'until', alright: 'all right',
};
const smallNumbers = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty',
];
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const numberRows = smallNumbers.map((surface, value) => ({ surface, canonical: String(value) }));
for (let decade = 2; decade <= 9; decade += 1) {
  if (decade > 2) numberRows.push({ surface: tens[decade - 2], canonical: String(decade * 10) });
  for (let unit = 1; unit <= 9; unit += 1) {
    for (const separator of [' ', '-']) {
      numberRows.push({
        surface: `${tens[decade - 2]}${separator}${smallNumbers[unit]}`,
        canonical: String(decade * 10 + unit),
      });
    }
  }
}
numberRows.push(
  { surface: 'hundred', canonical: '100' }, { surface: 'one hundred', canonical: '100' },
  { surface: 'thousand', canonical: '1000' }, { surface: 'million', canonical: '1000000' },
);

export const NUMBER_SURFACE_WORDS = new Set(numberRows.flatMap(({ surface }) => surface.split(' ')));
export const EQUIVALENCE_ROWS = [
  ...Object.entries(contractions).map(([surface, canonical]) => ({ surface, canonical })),
  ...numberRows,
  ...Object.entries(spelling).map(([surface, canonical]) => ({ surface, canonical })),
  ...Object.entries(colloquial).map(([surface, canonical]) => ({ surface, canonical })),
];
// Explicit fixed points make editing and reviewing the table straightforward.
for (const canonical of new Set(EQUIVALENCE_ROWS.map((row) => row.canonical))) {
  if (!EQUIVALENCE_ROWS.some((row) => row.surface === canonical)) {
    EQUIVALENCE_ROWS.push({ surface: canonical, canonical });
  }
  for (const word of canonical.split(' ')) {
    if (!EQUIVALENCE_ROWS.some((row) => row.surface === word)) {
      EQUIVALENCE_ROWS.push({ surface: word, canonical: word });
    }
  }
}

export function buildEquivalenceIndex(rows = EQUIVALENCE_ROWS) {
  return {
    map: new Map(rows.map(({ surface, canonical }) => [surface, canonical])),
    maxWords: Math.max(1, ...rows.map(({ surface }) => surface.split(' ').length)),
    numberWords: NUMBER_SURFACE_WORDS,
  };
}

export function validateEquivalenceTable(rows) {
  const violations = [];
  const surfaces = new Set();
  const map = new Map(rows.map(({ surface, canonical }) => [surface, canonical]));
  rows.forEach(({ surface, canonical }, index) => {
    const fail = (reason) => violations.push({ row: index + 1, surface, reason });
    if (surfaces.has(surface)) fail('Duplicate surface form.');
    surfaces.add(surface);
    if (typeof surface !== 'string' || !surface || surface !== surface.toLowerCase()
      || !/^[\p{L}\p{N}' -]+$/u.test(surface) || surface.trim() !== surface
      || surface.includes('  ') || surface.split(' ').length > 3) {
      fail('Surface forms must be lowercase, contain 1–3 words, and use only letters, digits, apostrophes or hyphens.');
    }
    if (typeof canonical !== 'string' || !canonical || canonical !== canonical.toLowerCase()
      || !/^[\p{L}\p{N} ]+$/u.test(canonical) || canonical.trim() !== canonical
      || canonical.includes('  ')) {
      fail('Canonical forms must be lowercase words, without punctuation or extra whitespace.');
      return;
    }
    // Longest phrase first: a canonical phrase and each of its words must remain fixed.
    const words = canonical.split(' ');
    for (const phrase of [canonical, ...words]) {
      if (map.has(phrase) && map.get(phrase) !== phrase) fail(`Equivalence closure fails for: ${phrase}`);
    }
    for (let start = 0; start < words.length; start += 1) {
      for (let end = start + 1; end <= Math.min(words.length, start + 3); end += 1) {
        const phrase = words.slice(start, end).join(' ');
        if (map.has(phrase) && map.get(phrase) !== phrase) fail(`Re-expansion changes the canonical form: ${phrase}`);
      }
    }
  });
  return violations.length ? { ok: false, violations } : { ok: true };
}
