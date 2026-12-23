export const MAX_TASKS = 1000;
export const MAX_TASK_CHARACTERS = 50_000;

const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
const TIME_RANGE = `${TIME}(?:\\s*(?:–|—|-|→|to)\\s*${TIME})?`;
const LEADING_TIME = new RegExp(`^(?:\\[(${TIME_RANGE})\\]|\\((${TIME_RANGE})\\)|(${TIME_RANGE}))(?=\\s|$|[|:–—-])\\s*[|:–—-]?\\s*`, 'iu');
const SPEAKER = /^([\p{L}\p{N}][\p{L}\p{N} ._'’\-]{0,79}):(?!\d)\s*/u;
const SPEAKER_TIME = new RegExp(`^([\\p{L}\\p{N}][\\p{L}\\p{N} ._'’\\-]{0,79}?)\\s*[[(](${TIME_RANGE})[\\])]\\s*:?\\s*`, 'u');
const TRAILING_TIME = new RegExp(`^([\\p{L}\\p{N}][\\p{L}\\p{N} ._'’\\-]{0,79}?)\\s+(${TIME_RANGE})(?:[ \\t]*:[ \\t]*|[ \\t]*$)`, 'u');

function cleanTimestamp(value) {
  return value.trim().replace(/^\[([^\]\n]+)\]$/u, '$1').replace(/^\(([^)\n]+)\)$/u, '$1');
}

function isSpeakerName(value) {
  const words = value.trim().split(/[ \t]+/u);
  if (words.length > 4 || !/\p{L}/u.test(value)) return false;
  if (/^(?:host|guest|speaker|narrator|interviewer|interviewee)(?:[ \t]*\d+)?$/iu.test(value)) return true;
  if (/\p{N}/u.test(value)) return false;
  // A colon is not enough to turn a prose phrase such as "The point is this:"
  // into a speaker. Prefer explicit name-shaped labels over guessing.
  return words.every(word => /^(?:[\p{Lu}\p{Lt}][\p{L}\p{N}'’._-]*|\p{N}+|\p{Script=Han}+)$/u.test(word));
}

/**
 * Recognize only explicit turn headers. An ordinary wrapped line stays in the
 * same paragraph; punctuation never creates a new task.
 */
export function parseTaskHeader(line) {
  let text = line.trimStart();
  let speaker = '', timestamp = '', found = false;
  const speakerTime = SPEAKER_TIME.exec(text) ?? TRAILING_TIME.exec(text);
  if (speakerTime && isSpeakerName(speakerTime[1])) {
    speaker = speakerTime[1].trim();
    timestamp = speakerTime[2];
    text = text.slice(speakerTime[0].length);
    found = true;
  }
  for (let pass = 0; pass < 3; pass++) {
    const time = !timestamp && LEADING_TIME.exec(text);
    if (time) {
      timestamp = (time[1] ?? time[2] ?? time[3]).trim();
      text = text.slice(time[0].length);
      found = true;
      continue;
    }
    const name = !speaker && SPEAKER.exec(text);
    if (name && isSpeakerName(name[1])) {
      speaker = name[1].trim();
      text = text.slice(name[0].length);
      found = true;
      continue;
    }
    break;
  }
  // A word following a timestamp can be spoken text ("[00:18] Hello").
  // Names without an explicit separator remain text rather than disappearing.
  return { found, text, speaker, timestamp };
}

function taskDraft(text, speaker = '', timestamp = '', seq = 1) {
  return { seq, text, displayText: text, compareText: text, speaker, timestamp };
}

export function parseTasks(script) {
  if (typeof script !== 'string') return [];
  const tasks = [];
  let lines = [], speaker = '', timestamp = '';
  const flush = () => {
    const text = lines.join('\n').trim();
    if (text && /[\p{L}\p{N}]/u.test(text)) {
      tasks.push(taskDraft(text, speaker, timestamp, tasks.length + 1));
      speaker = ''; timestamp = '';
    }
    lines = [];
  };
  for (const line of script.replace(/\r\n?/gu, '\n').split('\n')) {
    if (!line.trim()) { flush(); continue; }
    const header = parseTaskHeader(line);
    if (!header.found) { lines.push(line); continue; }
    if (lines.length) flush();
    if (header.speaker) speaker = header.speaker;
    if (header.timestamp) timestamp = header.timestamp;
    if (header.text.trim()) lines.push(header.text);
  }
  flush();
  return tasks;
}

export function tasksToScript(tasks) {
  return tasks.map((task) => {
    const time = task.timestamp ? `[${task.timestamp}]` : '';
    const name = task.speaker ? `${task.speaker}:` : '';
    const header = [time, name].filter(Boolean).join(' ');
    return [header, task.text ?? task.displayText ?? ''].filter(Boolean).join('\n');
  }).join('\n\n');
}

export function validateTasks(raw) {
  const fail = message => ({ ok: false, field: 'tasks', message });
  if (!Array.isArray(raw) || !raw.length) return fail('Add at least one task with spoken text.');
  if (raw.length > MAX_TASKS) return fail(`A chapter can contain no more than ${MAX_TASKS.toLocaleString('en-US')} tasks.`);
  const tasks = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fail('Each task must contain text and optional speaker and timestamp labels.');
    const rawText = entry.text ?? entry.displayText;
    if (typeof rawText !== 'string' || !rawText.trim() || !/[\p{L}\p{N}]/u.test(rawText)) return fail('Each task must contain spoken text.');
    const text = rawText.trim();
    for (const field of ['speaker', 'timestamp']) {
      if (entry[field] != null && (typeof entry[field] !== 'string' || entry[field].length > 80 || /[\r\n]/u.test(entry[field]))) {
        return fail('Speaker and timestamp labels must be single lines of no more than 80 characters.');
      }
    }
    const speaker = (entry.speaker ?? '').trim();
    const timestamp = cleanTimestamp(entry.timestamp ?? '');
    tasks.push(taskDraft(text, speaker, timestamp, tasks.length + 1));
  }
  if (tasksToScript(tasks).length > MAX_TASK_CHARACTERS) return fail('The chapter, including task labels, must not exceed 50,000 characters.');
  return { ok: true, value: tasks };
}
