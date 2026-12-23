import test from 'node:test';
import assert from 'node:assert/strict';
import { groundBriefKeyTerms, validateBriefKeyTerms } from '../../src/core/keyTermGrounding.js';
import { safeTranscriptionBrief, validateBriefSafety } from '../../src/core/briefSafety.js';

const tasks = [
  { text: "Of course, tone and context change the meaning. She isn't showing enthusiasm.", speaker: 'Interpersonal' },
  { displayText: 'Cultural connotation is different from a direct translation. They build relationships.' },
];

test('key terms must be whole source words or one contiguous phrase in a single task', () => {
  const brief = {
    summary: 'Topic: interpersonal communication.\nContext: Independent background can use broader language.\nKey terms: of course; tone; context; enthusiasm; interpersonal relationships; cultural implications; language nuances',
    keywords: ['connotation', 'relationships', 'personal', 'enthusiastic', 'implications', 'context tone'],
  };
  const snapshot = structuredClone(brief);
  const invalid = validateBriefKeyTerms(brief, tasks);
  assert.equal(invalid.rule, 'keyword_not_in_source');
  assert.deepEqual(invalid.invalidTerms, [
    'interpersonal relationships', 'cultural implications', 'language nuances', 'personal',
    'enthusiastic', 'implications', 'context tone',
  ]);
  assert.doesNotMatch(invalid.message, /\p{Script=Han}/u);
  assert.deepEqual(groundBriefKeyTerms(brief, tasks), {
    summary: 'Topic: interpersonal communication.\nContext: Independent background can use broader language.\nKey terms: of course; tone; context; enthusiasm',
    keywords: ['connotation', 'relationships'],
  });
  assert.deepEqual(brief, snapshot, 'grounding must not mutate saved notes or their keyword arrays');
  assert.equal(validateBriefKeyTerms(groundBriefKeyTerms(brief, tasks), tasks).ok, true);
});

test('membership tolerates case, typographic quotes, hyphen variants and layout whitespace only', () => {
  const source = [{ text: "Discuss the HALF‑HEARTED delivery. It isn’t easy to keep a natural\nspeaking rhythm." }];
  const supported = { summary: 'Key terms: half-hearted; ISN’T; natural speaking rhythm', keywords: [] };
  assert.equal(validateBriefKeyTerms(supported, source).ok, true);
  assert.deepEqual(groundBriefKeyTerms(supported, source), supported);
  assert.deepEqual(groundBriefKeyTerms({
    summary: 'Key terms: halfhearted; half hearted; is not; speaking rhythms; rhythmic',
    keywords: ['easiness'],
  }, source), { summary: '', keywords: [] }, 'no stemming, spelling substitutions or contraction expansion');
  assert.equal(validateBriefKeyTerms({ summary: 'Key terms: interpersonal', keywords: [] }, tasks).ok, false,
    'speaker labels are not spoken vocabulary');
  assert.equal(validateBriefKeyTerms({ summary: 'Key terms: complete answer', keywords: [] }, [
    { text: 'A complete' }, { text: 'answer appears next.' },
  ]).ok, false, 'two different tasks cannot be joined to manufacture a phrase');
  assert.equal(validateBriefKeyTerms({ summary: 'Key terms: tone; context', keywords: [] }, [
    { text: 'A gentle tone—context matters.' },
  ]).ok, true, 'sentence dashes separate words rather than creating a hyphenated vocabulary item');
});

test('inline and multiline key-term headings stop at context sections and preserve all other prose', () => {
  const multiline = {
    summary: 'Topic: Social confidence.\nKEY TERMS:\n- tone\n- imaginary\n* context\nNames: A fictional expert.\nListening focus: interpersonal rhythm.',
    keywords: [],
  };
  const result = groundBriefKeyTerms(multiline, tasks);
  assert.equal(result.summary, 'Topic: Social confidence.\nKEY TERMS:\ntone; context\nNames: A fictional expert.\nListening focus: interpersonal rhythm.');
  assert.equal(validateBriefKeyTerms(result, tasks).ok, true);
  const inline = {
    summary: 'Topic: A broad summary. Keywords: tone, invented. Context: A useful independent description. Key words: context; fake Names: An unrelated proper noun.',
    keywords: [],
  };
  assert.deepEqual(groundBriefKeyTerms(inline, tasks), {
    summary: 'Topic: A broad summary. Keywords: tone Context: A useful independent description. Key words: context Names: An unrelated proper noun.',
    keywords: [],
  });
  const markdown = {
    summary: '**Key terms:**\n1. tone\n2. fictional\n**Context:** General interpersonal background.',
    keywords: [],
  };
  assert.deepEqual(groundBriefKeyTerms(markdown, tasks), {
    summary: '**Key terms:**\ntone\n**Context:** General interpersonal background.',
    keywords: [],
  });
});

test('all-unsupported terms are omitted without dropping independent background', () => {
  const summary = 'Topic: interpersonal relationships.\nContext: An independently worded explanation.\nKey terms: nonexistent\nNames: A topic expert.';
  assert.deepEqual(groundBriefKeyTerms({ summary, keywords: ['imaginary'] }, tasks), {
    summary: 'Topic: interpersonal relationships.\nContext: An independently worded explanation.\nNames: A topic expert.', keywords: [],
  });
  assert.deepEqual(groundBriefKeyTerms({ recognitionContext: summary }, tasks),
    groundBriefKeyTerms({ summary, keywords: [] }, tasks));
  assert.deepEqual(groundBriefKeyTerms({ summary: 'Plain background remains free to mention interpersonal relationships.', keywords: [] }, []), {
    summary: 'Plain background remains free to mention interpersonal relationships.', keywords: [],
  });
});

test('legacy arrays are grounded, invalid manual vocabulary is rejected and answer-copy guards retain precedence', () => {
  const note = { summary: 'Topic: politeness.', keywords: ['tone', 'interpersonal relationships'] };
  assert.equal(validateBriefSafety(note, tasks).rule, 'keyword_not_in_source');
  assert.deepEqual(safeTranscriptionBrief(note, tasks), { summary: note.summary, keywords: ['tone'] });
  const copiedTask = 'Please speak slowly and let the listener respond.';
  const copied = { summary: `Topic: dialogue.\nKey terms: ${copiedTask}`, keywords: [] };
  assert.deepEqual(groundBriefKeyTerms(copied, [copiedTask]), copied, 'grounding cannot hide a complete answer');
  assert.equal(validateBriefSafety(copied, [copiedTask]).rule, 'summary_copies_task');
  assert.deepEqual(safeTranscriptionBrief(copied, [copiedTask]), { summary: '', keywords: [] });
  assert.equal(validateBriefSafety({
    summary: 'Key terms: Please speak slowly and let the listener', keywords: [],
  }, [copiedTask]).rule, 'summary_copies_task', 'a grounded six-word excerpt is still blocked');
});

test('ASR filters unsupported terms out of unified notes without rewriting saved data or exceeding the budget', () => {
  const summary = 'Topic: interpersonal communication.\nKey terms: tone; interpersonal relationships; context';
  const brief = { summary, keywords: ['enthusiasm', 'invented'] };
  const snapshot = structuredClone(brief);
  assert.deepEqual(safeTranscriptionBrief(brief, tasks), {
    summary: 'Topic: interpersonal communication.\nKey terms: tone; context', keywords: ['enthusiasm'],
  });
  assert.deepEqual(brief, snapshot);
  const excessive = { summary: `${'background '.repeat(299)}\nKey terms: invented`, keywords: ['tone'] };
  const bounded = safeTranscriptionBrief(excessive, tasks);
  assert.ok(`${bounded.summary} ${bounded.keywords.join(' ')}`.trim().split(/\s+/u).length <= 300);
});
