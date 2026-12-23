import { tokenize } from './normalizer.js';
import { limitBrief } from './briefText.js';
import { groundBriefKeyTerms, validateBriefKeyTerms } from './keyTermGrounding.js';

const taskWords = (tasks) => tasks.map((task) => tokenize(
  typeof task === 'string' ? task : task?.compareText ?? task?.text ?? task?.displayText ?? '',
));
const phrase = (words) => words.join(' ');

function copiedFields(brief, tasks) {
  const references = taskWords(tasks);
  const summary = typeof brief?.summary === 'string' ? brief.summary : '';
  const keywords = Array.isArray(brief?.keywords) ? brief.keywords : [];
  const summaryWords = tokenize(summary);
  const summaryText = ` ${phrase(summaryWords)} `;
  const excerpts = new Set();
  for (let index = 0; index + 6 <= summaryWords.length; index++) {
    excerpts.add(phrase(summaryWords.slice(index, index + 6)));
  }
  const unsafeSummary = references.some((words) => {
    if (words.length >= 2 && summaryText.includes(` ${phrase(words)} `)) return true;
    if (!excerpts.size) return false;
    for (let index = 0; index + 6 <= words.length; index++) {
      if (excerpts.has(phrase(words.slice(index, index + 6)))) return true;
    }
    return false;
  });
  const completeAnswers = new Set(references.filter((words) => words.length >= 2).map(phrase));
  const unsafeKeywords = keywords.map((keyword) => typeof keyword !== 'string'
    || completeAnswers.has(phrase(tokenize(keyword))));
  return { unsafeSummary, unsafeKeywords };
}

/**
 * Reject literal answer copies after normalizing spelling, punctuation and
 * contractions. This is a local lexical guard, not a semantic paraphrase test.
 */
export function validateBriefSafety(brief, tasks) {
  const { unsafeSummary, unsafeKeywords } = copiedFields(brief, tasks);
  if (unsafeSummary) {
    return { ok: false, rule: 'summary_copies_task',
      message: 'Keep recognition context about the topic only. Do not include a complete task answer of two or more words, or a six-word script excerpt.' };
  }
  if (unsafeKeywords.some(Boolean)) {
    return { ok: false, rule: 'keyword_copies_task',
      message: 'Use names or topic terms as keywords, not a complete task answer.' };
  }
  return validateBriefKeyTerms(brief, tasks);
}

/** Drop unsafe saved fields before recognition, without editing stored data. */
export function safeTranscriptionBrief(brief, tasks) {
  const grounded = groundBriefKeyTerms(brief, tasks);
  const { unsafeSummary, unsafeKeywords } = copiedFields(grounded, tasks);
  return limitBrief({
    summary: unsafeSummary ? '' : grounded.summary,
    keywords: grounded.keywords
      .filter((_, index) => !unsafeKeywords[index]),
  });
}
