import { countWords, MAX_RECOGNITION_CONTEXT_WORDS } from './briefText.js';

/** Source length guides generated detail; saved and manually edited notes have no minimum. */
export function recognitionContextPolicy(sourceText) {
  const sourceWords = countWords(sourceText);
  const [targetMinWords, targetMaxWords, minimumGeneratedWords] = sourceWords < 200
    ? [30, 80, 0]
    : sourceWords < 800 ? [80, 140, 0]
      : sourceWords < 1500 ? [140, 220, 80] : [180, 260, 100];
  return { sourceWords, targetMinWords, targetMaxWords, minimumGeneratedWords };
}

export function buildRecognitionContextGuidance(sourceText) {
  const policy = recognitionContextPolicy(sourceText);
  const midpoint = Math.round((policy.targetMinWords + policy.targetMaxWords) / 2);
  const floor = policy.minimumGeneratedWords
    ? `Existing generation validation floor: at least ${policy.minimumGeneratedWords} words. A note below ${policy.minimumGeneratedWords} words will be rejected. This floor is not the target; write toward ${midpoint} words within the requested range.`
    : 'No generated word-count floor applies at this source length; the requested target range still determines the expected useful detail.';
  return `Recognition-context guidance from the application (not transcript content):
The source contains ${policy.sourceWords} words. Aim for ${policy.targetMinWords} to ${policy.targetMaxWords} words in recognitionContext, with an absolute maximum of ${MAX_RECOGNITION_CONTEXT_WORDS} words including headings.
${floor}
Write recognitionContext FIRST in the JSON object, before tasks or any other requested fields. Finish its full background note before emitting the requested task plan.
This range describes the expected meaningful detail for the source. Develop Topic and Context across its relevant facets; do not reduce a long source to a few-dozen-word overview or a keyword list.
Scale useful detail to this source: cover its relevant topics, conversation setting, communication purposes, themes, contrasts and vocabulary. Use independently worded background rather than retelling dialogue.
Aim near the middle of the requested range: approximately ${midpoint} words. Before returning, privately count the note's words. If below ${policy.targetMinWords}, develop additional relevant independent background; if above ${policy.targetMaxWords}, tighten it. Recheck the existing floor, the 300-word maximum and the answer-copy restrictions before returning; do not output a word count or your checking process.
The target range guides depth, not padding. Do not invent facts, repeat points, or copy source clauses merely to add words.`;
}

/** Apply only to newly generated notes, never manual edits, saved data or ASR. */
export function validateGeneratedRecognitionContext({ sourceText, recognitionContext }) {
  const policy = recognitionContextPolicy(sourceText);
  const contextWords = countWords(recognitionContext);
  if (contextWords < policy.minimumGeneratedWords) {
    return {
      ok: false,
      rule: 'context_too_short',
      minimumWords: policy.minimumGeneratedWords,
      contextWords,
      message: 'The generated recognition context was too short for this transcript. The previous context has been preserved.',
    };
  }
  return { ok: true };
}
