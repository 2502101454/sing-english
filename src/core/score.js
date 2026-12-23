export function sentenceScore(matched, total) {
  if (total === 0 || matched === total) return 100;
  if (matched === 0) return 0;
  return Math.max(1, Math.min(99, Math.round(100 * matched / total)));
}

export function chapterScore(items) {
  const total = items.reduce((sum, item) => sum + item.total, 0);
  const matched = items.reduce((sum, item) => sum + item.matched, 0);
  if (total === 0 || items.every((item) => item.passed)) return 100;
  return sentenceScore(matched, total);
}
