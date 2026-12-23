const ABBREVIATIONS = new Set([
  'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'sr.', 'jr.', 'st.', 'vs.', 'etc.',
  'e.g.', 'i.e.', 'a.m.', 'p.m.', 'u.s.', 'u.k.',
]);
const CLOSING = new Set([...`"'”’)]»`]);

export function matchSpeakerTag(line) {
  const match = /^((?:[^\s:.!?]+)(?:[ \t]+[^\s:.!?]+){0,2}):(?=\s|$)[ \t]*/.exec(line);
  return match && match[1].length <= 30 ? match[0] : null;
}

export function isDiscardedLine(line) {
  const text = line.trim();
  if (!text) return true;
  const speaker = matchSpeakerTag(text);
  return speaker !== null && text.slice(speaker.length).trim() === '';
}

export function referenceText(script) {
  return script.split(/\r?\n/).filter((line) => !isDiscardedLine(line)).join('\n');
}

function isPeriodException(line, position) {
  if (/\d/.test(line[position - 1] ?? '') && /\d/.test(line[position + 1] ?? '')) return true;
  if (/[A-Z]/.test(line[position - 1] ?? '')
    && (position === 1 || /[\s.]/.test(line[position - 2] ?? ''))) return true;
  let start = position - 1;
  while (start >= 0 && !/\s/.test(line[start])) start -= 1;
  const token = line.slice(start + 1, position + 1).replace(/^["'“‘(]+/, '').toLowerCase();
  return ABBREVIATIONS.has(token);
}

function splitLine(line) {
  const segments = [];
  let start = 0;
  for (let position = 0; position < line.length; position += 1) {
    const character = line[position];
    if (!'.?!'.includes(character)) continue;
    if (character === '.' && isPeriodException(line, position)) continue;
    let end = position + 1;
    while (end < line.length && CLOSING.has(line[end])) end += 1;
    if (end < line.length && !/\s/.test(line[end])) continue;
    segments.push(line.slice(start, end).trim());
    start = end;
    position = end - 1;
  }
  if (line.slice(start).trim()) segments.push(line.slice(start).trim());
  return segments;
}

export function splitScript(script) {
  const items = [];
  for (const rawLine of script.split(/\r?\n/)) {
    if (isDiscardedLine(rawLine)) continue;
    const line = rawLine.trim();
    const speaker = matchSpeakerTag(line);
    splitLine(line).forEach((displayText, index) => {
      const compareText = index === 0 && speaker ? displayText.slice(speaker.length).trim() : displayText;
      if (compareText) items.push({ seq: items.length + 1, displayText, compareText });
    });
  }
  return items;
}
