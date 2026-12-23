import { tokenize, NUMBER_SURFACE_WORDS } from './normalizeLite.js';
export { countWords } from './briefRules.js';

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
export function formatDate(iso) {
  if (!iso) return 'Not practiced yet';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date);
}
export function sortChapters(chapters) {
  return [...chapters].sort((a, b) => Number(Boolean(b.lastPracticedAt)) - Number(Boolean(a.lastPracticedAt))
    || String(b.lastPracticedAt ?? b.createdAt).localeCompare(String(a.lastPracticedAt ?? a.createdAt))
    || b.id - a.id);
}
export function filterItems(items, filter = 'all') {
  return items.filter((item) => {
    const practiced = Boolean(item.practiced || item.comparedAt || item.recording || item.batchRecordingId || item.passed);
    return filter === 'all' || (filter === 'passed' ? item.passed : filter === 'unpracticed' ? !practiced : !item.passed && practiced);
  });
}
export function validatePdfFile(file) {
  if (!/\.pdf$/iu.test(file?.name ?? '')) return { ok: false, limit: 'extension', message: 'Choose a file with the .pdf extension.' };
  if (file.type !== 'application/pdf') return { ok: false, limit: 'contentType', message: 'The file type must be application/pdf.' };
  if (file.size > 32 * 1024 * 1024) return { ok: false, limit: 'size', message: 'PDF files must be 32 MB or smaller.' };
  return { ok: true };
}
export function validateChapter({ title, script }) {
  if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 100) return { ok: false, message: 'Chapter titles must contain 1 to 100 characters.' };
  if (typeof script !== 'string' || !script.trim()) return { ok: false, message: 'Paste a script or import text from a PDF first.' };
  if (script.length > 50000) return { ok: false, message: 'Scripts must contain no more than 50,000 characters.' };
  return { ok: true, value: { title: title.trim(), script } };
}
export function parseRoute(hash = '#/') {
  const value = hash.replace(/^#/u, '') || '/';
  if (value === '/') return { name: 'home' };
  if (value === '/new') return { name: 'new' };
  if (value === '/settings') return { name: 'settings' };
  const continuous = value.match(/^\/chapters\/(\d+)\/continuous(?:\?(.*))?$/u);
  if (continuous) {
    const raw = new URLSearchParams(continuous[2] ?? '').get('items') ?? '';
    const itemIds = /^\d+(?:,\d+)*$/u.test(raw) ? raw.split(',').map(Number) : [];
    return { name: 'continuous', chapterId: Number(continuous[1]), itemIds };
  }
  const item = value.match(/^\/chapters\/(\d+)\/items\/(\d+)$/u);
  if (item) return { name: 'retry', chapterId: Number(item[1]), itemId: Number(item[2]) };
  const chapter = value.match(/^\/chapters\/(\d+)$/u);
  if (chapter) return { name: 'chapter', chapterId: Number(chapter[1]) };
  return { name: 'notFound' };
}
export function markUnmatched(displayText, unmatchedWords = [], { skipSpeakerPrefix = false } = {}) {
  const counts = new Map();
  for (const word of unmatchedWords) counts.set(word, (counts.get(word) ?? 0) + 1);
  // Keep all punctuation and spaces in the rendered text. Speaker labels are
  // display-only and must not consume an unmatched word.
  const speaker = skipSpeakerPrefix ? displayText.match(/^\s*[^.!?:\n]{1,30}:\s*/u)?.[0] ?? '' : '';
  const parts = [];
  if (speaker) parts.push({ word: speaker, unmatched: false });
  const text = displayText.slice(speaker.length);
  const wordPattern = /['’‘]?[\p{L}\p{N}]+(?:['’‘-][\p{L}\p{N}]+)*/gu;
  const matches = [...text.matchAll(wordPattern)];
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (match.index > cursor) parts.push({ word: text.slice(cursor, match.index), unmatched: false });
    let surface = match[0], tokens = tokenize(surface);
    // Spoken numbers are context-sensitive equivalences: "twenty three" is
    // one canonical word, while an unsupported run such as "one two" stays as
    // words. Match the whole number run before assigning display highlights.
    if (NUMBER_SURFACE_WORDS.has(surface.toLowerCase())) {
      const insideUnsupportedRun = i > 0
        && NUMBER_SURFACE_WORDS.has(matches[i - 1][0].toLowerCase())
        && /^\s+$/u.test(text.slice(matches[i - 1].index + matches[i - 1][0].length, match.index));
      let end = i;
      while (end + 1 < matches.length
        && NUMBER_SURFACE_WORDS.has(matches[end + 1][0].toLowerCase())
        && /^\s+$/u.test(text.slice(matches[end].index + matches[end][0].length, matches[end + 1].index))) end++;
      const run = text.slice(match.index, matches[end].index + matches[end][0].length);
      const normalizedRun = tokenize(run);
      if (insideUnsupportedRun) tokens = [surface.toLowerCase()];
      else if (end > i && normalizedRun.length === 1) {
        surface = run; tokens = normalizedRun; i = end;
      } else if (end > i) {
        // The shared normalizer deliberately leaves unsupported runs alone.
        tokens = [surface.toLowerCase()];
      }
    }
    let unmatched = false;
    // Contractions and numbers may expand to several canonical words. One
    // surface occurrence is highlighted if any of its canonical words is missing.
    for (const normalized of tokens) {
      if ((counts.get(normalized) ?? 0) > 0) {
        counts.set(normalized, counts.get(normalized) - 1);
        unmatched = true;
      }
    }
    parts.push({ word: surface, unmatched });
    cursor = match.index + surface.length;
  }
  if (cursor < text.length) parts.push({ word: text.slice(cursor), unmatched: false });
  return parts;
}
export function highlightedText(text, unmatchedWords, options) {
  return markUnmatched(text, unmatchedWords, options).map((part) => part.unmatched ? `<mark class="unmatched">${escapeHtml(part.word)}</mark>` : escapeHtml(part.word)).join('');
}
export const categoryMessages = {
  auth: 'Authentication failed. Check OPENAI_API_KEY in .env, then restart the local server.',
  quota: 'Quota exceeded. Check your API balance or usage limits.',
  network: 'The network is unavailable or the request timed out. Check your connection and try again.',
  other: 'The service could not complete the request. Please try again later.',
};
const pdfMessages = {
  no_text: 'No spoken transcript was found in this PDF. Try another transcript PDF.',
  page_limit: 'The PDF service could not process this many pages. Split the PDF into smaller files.',
  pdf_invalid: 'The PDF could not be read. Choose a valid, unlocked PDF and try again.',
  pdf_context_invalid: 'The generated recognition context was invalid or too close to the transcript. Your extracted text is still available. Click Send to try again.',
  pdf_context_too_short: 'The generated recognition context was too short for this transcript. Your extracted text is still available. Click Send to try again.',
  pdf_page_limit: 'PDF files must contain between 1 and 100 pages. Split the PDF into smaller files.',
  pdf_render: 'The PDF pages could not be prepared. Check the PDF and try again. If this continues, rerun the Finch setup script.',
  pdf_timeout: 'Processing the PDF took too long. Try a smaller PDF or try again later.',
  pdf_incomplete: 'Some PDF pages or dialogue could not be fully processed. No partial task list was accepted. Try uploading the PDF again.',
  pdf_truncated: 'The PDF service returned a shortened result. No partial task list was accepted. Try a smaller PDF.',
  pdf_too_long: 'The extracted transcript exceeds 50,000 characters. Split the PDF into smaller files.',
  text_invalid: 'The full text could not be processed. Check the spoken text and paragraph boundaries, then click Send to try again.',
  text_no_text: 'No practice text was returned. Your full text is still available. Review it and click Send to try again.',
  text_incomplete: 'Some dialogue could not be fully processed. No partial task list was accepted. Your full text is still available. Click Send to try again.',
  text_context_invalid: 'The generated recognition context was invalid or too close to the transcript. Your full text is still available. Click Send to try again.',
  text_context_too_short: 'The generated recognition context was too short for this transcript. Your full text is still available. Click Send to try again.',
  text_truncated: 'The text service returned a shortened result. No partial task list was accepted. Try sending a shorter text.',
  text_too_long: 'The full text exceeds 50,000 characters. Divide it into smaller chapters.',
  text_timeout: 'Processing the text took too long. Your full text is still available. Click Send to try again later.',
};
export function providerMessage(error) {
  if (error?.code === 'API_KEY_MISSING') return 'No API key configured. Set OPENAI_API_KEY in .env, then restart the local server.';
  if (['auth', 'quota'].includes(error?.category)) return categoryMessages[error.category];
  return pdfMessages[error?.hint] ?? categoryMessages[error?.category] ?? error?.message ?? 'The request failed. Please try again.';
}
