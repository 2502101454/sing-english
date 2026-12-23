export function alignWords(source, transcript) {
  const n = source.length;
  const m = transcript.length;
  if (!n || !m) return [];
  // 50,000 script characters and a 30-minute recording are the application bounds.
  // Reject pathological provider responses rather than allocating unlimited memory.
  if ((n + 1) * (m + 1) > 60_000_000) throw new RangeError('The text is too long to compare. Use a shorter chapter or recording.');
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const offset = i * width + j;
      table[offset] = source[i] === transcript[j]
        ? table[offset + width + 1] + 1
        : Math.max(table[offset + width], table[offset + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const offset = i * width + j;
    if (source[i] === transcript[j] && table[offset] === table[offset + width + 1] + 1) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (table[offset] === table[offset + width]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}
