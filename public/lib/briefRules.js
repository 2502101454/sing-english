export const countWords = (text) => String(text ?? '').trim().split(/\s+/u).filter(Boolean).length;
export const keywordLinesToList = (text) => String(text ?? '').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);

export function recognitionContext(brief = {}) {
  if (typeof brief.recognitionContext === 'string') return brief.recognitionContext;
  const summary = brief.summary ?? brief.briefSummary ?? '';
  const rawKeywords = brief.keywords ?? brief.briefKeywords ?? [];
  const keywords = Array.isArray(rawKeywords) ? rawKeywords : keywordLinesToList(rawKeywords);
  return [summary, keywords.length ? `Key terms: ${keywords.join(', ')}` : ''].filter(Boolean).join('\n\n');
}

export function validateBrief(input) {
  if (input && Object.hasOwn(input, 'recognitionContext')) {
    if (typeof input.recognitionContext !== 'string' || countWords(input.recognitionContext) > 300)
      return { ok: false, rule: 'context_words', message: 'Recognition context must contain no more than 300 words.' };
    return { ok: true, value: { recognitionContext: input.recognitionContext.trim() } };
  }
  if (typeof input?.summary !== 'string') return { ok: false, rule: 'summary_words', message: 'The topic summary must be text with no more than 300 words.' };
  const summary = input.summary.trim();
  if (countWords(summary) > 300) return { ok: false, rule: 'summary_words', message: 'The topic summary must contain no more than 300 words.' };
  if (!Array.isArray(input?.keywords) || input.keywords.length > 40) return { ok: false, rule: 'keywords_count', message: 'Use no more than 40 keywords.' };
  const keywords = [];
  const seen = new Set();
  for (const rawWord of input.keywords) {
    if (typeof rawWord !== 'string') return { ok: false, rule: 'keyword_words', message: 'Each keyword must contain 1 to 4 words.' };
    const word = rawWord.trim();
    if (countWords(word) < 1 || countWords(word) > 4) return { ok: false, rule: 'keyword_words', message: `Keyword "${word}" must contain 1 to 4 words.` };
    if (/[<>\r\n]/u.test(word)) return { ok: false, rule: 'keyword_chars', message: `Keyword "${word}" cannot contain <, > or line breaks.` };
    const key = word.toLowerCase();
    if (seen.has(key)) return { ok: false, rule: 'keyword_duplicate', message: `Keyword "${word}" is duplicated (ignoring case).` };
    seen.add(key);
    keywords.push(word);
  }
  if (countWords(recognitionContext({ summary, keywords })) > 300) return { ok: false, rule: 'context_words', message: 'Recognition context must contain no more than 300 words in total.' };
  return { ok: true, value: { summary, keywords } };
}
