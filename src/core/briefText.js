export const MAX_RECOGNITION_CONTEXT_WORDS = 300;
export const BRIEF_SUMMARY_MAX_WORDS = MAX_RECOGNITION_CONTEXT_WORDS;
export const BRIEF_KEYWORDS_MAX = 40;
export const KEYWORD_MIN_WORDS = 1;
export const KEYWORD_MAX_WORDS = 4;

export function countWords(text) {
  return String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
}

export function truncateWords(text, maximum) {
  return text.trim().split(/\s+/).slice(0, maximum).join(' ');
}

export function normalizeKeywordLines(text) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Display legacy structured notes in the same editable field as new notes. */
export function formatRecognitionContext(brief = {}) {
  if (typeof brief.recognitionContext === 'string') return brief.recognitionContext.trim();
  const summary = typeof brief.summary === 'string' ? brief.summary.trim() : '';
  const keywords = (Array.isArray(brief.keywords) ? brief.keywords : [])
    .filter(keyword => typeof keyword === 'string' && keyword.trim()).map(keyword => keyword.trim());
  return [summary, keywords.length ? `Key terms: ${keywords.join(', ')}` : ''].filter(Boolean).join('\n\n');
}

/** Bound outbound hints without rewriting saved legacy data. */
export function limitBrief(brief = {}) {
  const summary = typeof brief.summary === 'string' ? brief.summary.trim() : '';
  const boundedSummary = countWords(summary) > MAX_RECOGNITION_CONTEXT_WORDS
    ? truncateWords(summary, MAX_RECOGNITION_CONTEXT_WORDS) : summary;
  const keywords = [];
  for (const keyword of Array.isArray(brief.keywords) ? brief.keywords : []) {
    if (typeof keyword !== 'string') continue;
    if (countWords(formatRecognitionContext({ summary: boundedSummary, keywords: [...keywords, keyword] }))
      <= MAX_RECOGNITION_CONTEXT_WORDS) keywords.push(keyword);
  }
  return { summary: boundedSummary, keywords };
}

function parseJsonObject(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function firstBraceBlock(raw) {
  const start = raw.indexOf('{');
  if (start < 0) return '';
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let position = start; position < raw.length; position += 1) {
    const character = raw[position];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) return raw.slice(start, position + 1);
    }
  }
  return '';
}

export function sanitizeBrief(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'unparsable' };
  const object = parseJsonObject(raw.trim()) ?? parseJsonObject(firstBraceBlock(raw));
  if (!object) return { ok: false, reason: 'unparsable' };
  if (Object.hasOwn(object, 'recognitionContext')) {
    if (typeof object.recognitionContext !== 'string') return { ok: false, reason: 'unparsable' };
    const text = object.recognitionContext.trim();
    if (!text) return { ok: false, reason: 'empty' };
    return { ok: true, brief: limitBrief({ summary: text, keywords: [] }) };
  }
  let summary = typeof object.summary === 'string' ? object.summary.trim() : '';
  if (countWords(summary) > BRIEF_SUMMARY_MAX_WORDS) summary = truncateWords(summary, BRIEF_SUMMARY_MAX_WORDS);
  const keywords = [];
  const seen = new Set();
  for (const rawKeyword of Array.isArray(object.keywords) ? object.keywords : []) {
    if (typeof rawKeyword !== 'string') continue;
    const keyword = rawKeyword.trim();
    if (!keyword || /[<>\r\n]/.test(keyword) || countWords(keyword) > KEYWORD_MAX_WORDS) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
    if (keywords.length === BRIEF_KEYWORDS_MAX) break;
  }
  if (!summary && !keywords.length) return { ok: false, reason: 'empty' };
  return { ok: true, brief: limitBrief({ summary, keywords }) };
}

export function validateBrief(input) {
  const fail = (rule, message) => ({ ok: false, rule, message });
  if (input && Object.hasOwn(input, 'recognitionContext')) {
    if (typeof input.recognitionContext !== 'string'
      || countWords(input.recognitionContext) > MAX_RECOGNITION_CONTEXT_WORDS) {
      return fail('context_words', 'Recognition context must be text containing no more than 300 words in total.');
    }
    return { ok: true, value: { summary: input.recognitionContext.trim(), keywords: [] } };
  }
  if (!input || typeof input.summary !== 'string') return fail('summary_words', 'The summary must be text containing no more than 300 words.');
  const summary = input.summary.trim();
  if (countWords(summary) > BRIEF_SUMMARY_MAX_WORDS) return fail('summary_words', 'The summary must not exceed 300 words.');
  if (!Array.isArray(input.keywords) || input.keywords.length > BRIEF_KEYWORDS_MAX) {
    return fail('keywords_count', 'The brief must not contain more than 40 keywords.');
  }
  const keywords = [];
  const seen = new Set();
  for (const rawKeyword of input.keywords) {
    if (typeof rawKeyword !== 'string') return fail('keyword_words', 'Each keyword must contain 1 to 4 words.');
    const keyword = rawKeyword.trim();
    const words = countWords(keyword);
    if (words < KEYWORD_MIN_WORDS || words > KEYWORD_MAX_WORDS) {
      return fail('keyword_words', `Keyword “${keyword}” must contain 1 to 4 words.`);
    }
    if (/[<>\r\n]/.test(keyword)) return fail('keyword_chars', `Keyword “${keyword}” must not contain <, > or line breaks.`);
    if (seen.has(keyword.toLowerCase())) return fail('keyword_duplicate', `Keyword “${keyword}” is duplicated (case-insensitive).`);
    seen.add(keyword.toLowerCase());
    keywords.push(keyword);
  }
  if (countWords(formatRecognitionContext({ summary, keywords })) > MAX_RECOGNITION_CONTEXT_WORDS) {
    return fail('context_words', 'Recognition context, including key terms, must not exceed 300 words in total.');
  }
  return { ok: true, value: { summary, keywords } };
}
