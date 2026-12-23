import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBriefSafety, safeTranscriptionBrief } from '../../src/core/briefSafety.js';

test('literal complete task answers are rejected in summaries after normalization', () => {
  const tasks = [{ text: "I don't know." }, { text: 'Take a breath.' }];
  for (const summary of ['I do not know.', 'A speaker says TAKE A BREATH before continuing.']) {
    const result = validateBriefSafety({ summary, keywords: [] }, tasks);
    assert.equal(result.ok, false);
    assert.equal(result.rule, 'summary_copies_task');
  }
  assert.equal(validateBriefSafety({ summary: 'A discussion about uncertainty and relaxation.', keywords: [] }, tasks).ok, true);
});

test('six-word excerpts from longer tasks are blocked without rejecting shorter shared topic phrases', () => {
  const tasks = ['We can take a breath and try again when the conversation feels difficult.'];
  assert.equal(validateBriefSafety({
    summary: 'The speakers discuss how to take a breath and try again in conversations.', keywords: [],
  }, tasks).rule, 'summary_copies_task');
  assert.equal(validateBriefSafety({
    summary: 'A discussion about how to take a breath during conversations.', keywords: [],
  }, tasks).ok, true, 'a shorter topic phrase does not supply the full task or a six-word excerpt');
  assert.equal(validateBriefSafety({
    summary: 'An article mentioning harmony.', keywords: [],
  }, ['arm']).ok, true, 'partial word matches are not answer copies');
});

test('keywords cannot equal complete multiword answers but proper nouns within longer tasks remain useful', () => {
  assert.equal(validateBriefSafety({ summary: '', keywords: ['THANK YOU'] }, ['Thank you.']).rule, 'keyword_copies_task');
  assert.equal(validateBriefSafety({ summary: '', keywords: ['I do not know'] }, ["I don't know."]).rule, 'keyword_copies_task');
  assert.equal(validateBriefSafety({ summary: '', keywords: ['New York', 'Lindsay'] }, [
    'Lindsay visited New York last summer.', 'Lindsay',
  ]).ok, true);
});

test('the final recognition guard drops only copied fields and leaves saved inputs untouched', () => {
  const brief = {
    summary: 'An introduction says thank you for joining.',
    keywords: ['Thank you', 'Lindsay', 'New York'],
  };
  const tasks = ['Thank you for joining.', 'Thank you.', 'Lindsay visited New York last summer.'];
  const snapshot = structuredClone(brief);
  assert.deepEqual(safeTranscriptionBrief(brief, tasks), { summary: '', keywords: ['Lindsay', 'New York'] });
  assert.deepEqual(brief, snapshot);
  const safeSummary = { summary: 'A conversation about polite greetings.', keywords: ['Thank you', 'Lindsay'] };
  assert.deepEqual(safeTranscriptionBrief(safeSummary, tasks), {
    summary: safeSummary.summary, keywords: ['Lindsay'],
  });
});

test('empty background remains valid while complete two-word answers are blocked in unified context', () => {
  assert.deepEqual(safeTranscriptionBrief({ summary: '', keywords: [] }, ['Hello world.']), { summary: '', keywords: [] });
  assert.equal(validateBriefSafety({ summary: 'Hello world.', keywords: [] }, ['Hello world.']).rule, 'summary_copies_task');
  assert.equal(validateBriefSafety({ summary: 'Background about greetings.\nKey terms: Thank you', keywords: [] }, ['Thank you.']).rule,
    'summary_copies_task', 'a single context field must keep the previous two-word keyword protection');
  assert.equal(validateBriefSafety({ summary: '', keywords: ['Hello'] }, ['Hello.']).ok, true,
    'single-word terms remain allowed as keywords');
  assert.equal(validateBriefSafety({ summary: 'Topic: relaxation.', keywords: [] }, ['Relaxation.']).ok, true,
    'a single-word topic term alone is not treated as an answer leak');
  assert.deepEqual(safeTranscriptionBrief({
    summary: 'Discussion about greetings. Key terms: Good morning', keywords: [],
  }, ['Good morning.']), { summary: '', keywords: [] });
});
