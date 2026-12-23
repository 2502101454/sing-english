import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings } from '../../src/config.js';
import { extractPdfText, extractPdfLocally, structurePdfText } from '../../src/providers/openaiPdfExtractor.js';
import { ProviderError } from '../../src/providers/providerError.js';

const settings = loadSettings({ OPENAI_API_KEY: 'fake-pdf-unit-key' }).settings;
const task = (text, speaker = '', timestamp = '') => ({ text, speaker, timestamp });
const payload = tasks => ({
  tasks,
  recognitionContext: 'Topic: informal social connection.',
});
const response = (value, finishReason = 'stop') => new Response(JSON.stringify({
  choices: [{ finish_reason: finishReason, message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }],
}));
const script = tasks => tasks.map(entry => [entry.speaker && `${entry.speaker}:`, entry.timestamp && `(${entry.timestamp})`, entry.text].filter(Boolean).join('\n')).join('\n\n');

function fixture(pageTexts, tasks, options = {}) {
  const state = { opened: 0, closed: 0, rendered: [], calls: [] };
  const openPages = async ({ pdf, signal }) => {
    state.opened++;
    assert.equal(pdf.toString(), '%PDF-synthetic-unit-document');
    return {
      pageCount: options.pageCount ?? pageTexts.length,
      async renderPage(number) {
        state.rendered.push(number);
        if (options.render) return options.render(number, signal);
        return { pageNumber: number, ocrText: pageTexts[number - 1] };
      },
      async close() { state.closed++; if (options.close) await options.close(); },
    };
  };
  const fetch = async (url, request) => {
    state.calls.push({ body: JSON.parse(request.body), signal: request.signal });
    assert.equal(state.rendered.length, pageTexts.length, 'all local extraction must finish before the one LLM request');
    return options.fetch ? options.fetch(request, state) : response(payload(tasks));
  };
  return { state, args: { settings, pdf: Buffer.from('%PDF-synthetic-unit-document'), filename: 'episode.pdf', openPages, fetch } };
}

test('eight pages are extracted locally in order before one text-only request preserves all 91 turns', async () => {
  const tasks = Array.from({ length: 91 }, (_, index) => task(
    `Spoken paragraph ${index + 1}. Several sentences stay together.`, index % 2 ? 'Guest' : 'Host',
    `${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}`,
  ));
  tasks[4].text = 'Quoted code &amp; and &#x20; stays literal.';
  tasks[82] = task('So good. I am excited for our listeners.', 'Lindsay', '10:36');
  tasks[83].speaker = 'Aubrey'; tasks[83].timestamp = '10:48';
  tasks.at(-1).timestamp = '11:04';
  let offset = 0;
  const pages = [10, 11, 12, 12, 13, 14, 11, 8].map(count => {
    const text = script(tasks.slice(offset, offset + count)); offset += count; return text;
  });
  pages[6] = pages[6].replace(tasks[82].text, '');
  pages[7] = `${tasks[82].text}\n${pages[7]}`;
  const recognitionContext = [
    'Topic: informal English communication; friendly conversation; confidence during casual interaction; attentive listening; considerate responses; curiosity about other people; everyday social connection; flexible conversational contributions; handling uncertainty without losing momentum; balancing enthusiasm with space for another person; maintaining a relaxed atmosphere; exchanging ideas in ordinary situations.',
    'Names: Lindsay; Aubrey.',
    'Context: The exercise encourages attentive participation and clear delivery while moving through a complete set of short passages. Learners can concentrate on natural timing, comfortable pacing, and a steady voice without rushing. The material offers opportunities to practice transitions between different voices and to remain engaged throughout a longer session. Keeping the source order helps preserve continuity and gives the reader a predictable path through the exercise. Reviewers should check that each passage retains its original wording and that the metadata remains separate from spoken content. These general listening conditions support focused practice without disclosing the expected response to the recognition system.',
    'Key terms: spoken paragraph; sentences; code.',
  ].join('\n');
  const env = fixture(pages, tasks, { fetch: async () => response({ tasks, recognitionContext }) });
  const result = await extractPdfText(env.args);
  assert.equal(result.recognitionContext, recognitionContext);
  assert.equal(result.tasks.length, 91);
  assert.equal(result.tasks[0].timestamp, '00:00');
  assert.equal(result.tasks.at(-1).timestamp, '11:04');
  assert.deepEqual(result.tasks[82], tasks[82]);
  assert.deepEqual(result.tasks[83], tasks[83]);
  assert.equal(result.tasks[4].text, tasks[4].text);
  assert.deepEqual(result.coverage, { pageCount: 8, processedPages: 8 });
  assert.deepEqual(env.state.rendered, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(env.state.calls.length, 1);
  assert.equal(env.state.closed, 1);
  assert.equal(result.extractionText, pages.map(text => text.trim()).join('\n\n'));
  const body = env.state.calls[0].body;
  assert.equal(typeof body.messages[1].content, 'string');
  assert.ok(body.messages[1].content.includes(result.extractionText));
  assert.doesNotMatch(JSON.stringify(body), /image_url|data:image|%PDF-synthetic/u);
});

test('local extraction repairs standalone OCR bars and preserves paragraphs across page boundaries', async () => {
  const tasks = [task('I love this. It continues onto this page.', 'Host', '00:18'), task('Another speaker.', 'Guest', '00:42')];
  const env = fixture(['Host:\n(00:18)\n| love this. It continues', 'onto this page.\nGuest:\n(00:42)\nAnother speaker.'], tasks);
  const result = await extractPdfText(env.args);
  assert.deepEqual(result.tasks, tasks);
  assert.match(result.extractionText, /I love this/u);
  assert.doesNotMatch(result.extractionText, /\| love/u);
});

test('blank pages are counted locally and entirely blank documents make no LLM request', async () => {
  const env = fixture(['', 'A spoken paragraph.'], [task('A spoken paragraph.')]);
  const result = await extractPdfText(env.args);
  assert.deepEqual(result.coverage, { pageCount: 2, processedPages: 2 });
  const blank = fixture(['', ' \n '], []);
  await assert.rejects(extractPdfText(blank.args), error => error.hint === 'no_text');
  assert.equal(blank.state.calls.length, 0);
  assert.equal(blank.state.closed, 1);
});

test('independent source labels reject missing, duplicated, reordered and invented role/time metadata', async () => {
  const source = 'Lindsay:\n(00:00)\nFirst turn.\nAubrey:\n(00:02)\nSecond turn.';
  for (const tasks of [
    [task('First turn.', 'Lindsay', '00:00')],
    [task('First turn.', 'Lindsay', '00:00'), task('Second turn.', 'Lindsay', '00:00')],
    [task('Second turn.', 'Aubrey', '00:02'), task('First turn.', 'Lindsay', '00:00')],
    [task('First turn.', 'Other', '00:00'), task('Second turn.', 'Aubrey', '00:02')],
    [task('First turn.', 'Lindsay', '00:00'), task('Second turn.', 'Aubrey', '00:03')],
  ]) {
    const env = fixture([source], tasks);
    await assert.rejects(extractPdfText(env.args), error => error.hint === 'pdf_incomplete');
    assert.equal(env.state.calls.length, 1);
    assert.equal(env.state.closed, 1);
  }
});

test('gross body omission and reordering fail even when role labels and task counts match', async () => {
  const original = Array.from({ length: 200 }, (_, index) => `word${index}`).join(' ');
  for (const text of [
    original.split(' ').slice(-30).join(' '),
    [...original.split(' ').slice(100), ...original.split(' ').slice(0, 100)].join(' '),
  ]) {
    const env = fixture([`Host:\n(00:00)\n${original}`], [task(text, 'Host', '00:00')]);
    await assert.rejects(extractPdfText(env.args), error => error.hint === 'pdf_incomplete');
  }
});

test('minor OCR repairs and small non-spoken furniture do not cause arithmetic false failures', async () => {
  const source = 'Podcast Buddy\nA conversation\nHost:\n(00:00)\nI love teh sunshine and all these wonderful conversations.\nPodcast Buddy';
  const env = fixture([source], [task('I love the sunshine and all these wonderful conversations.', 'Host', '00:00')]);
  const result = await extractPdfText(env.args);
  assert.equal(result.tasks[0].text, 'I love the sunshine and all these wonderful conversations.');
});

test('unlabelled or uncertain OCR still uses the one text segmentation request', async () => {
  for (const source of ['A plain paragraph without printed labels.', 'Host:\n(00:00)\nDialogue.\n(00:02)\nUnrecognised name.']) {
    const env = fixture([source], [task(source === 'A plain paragraph without printed labels.' ? source : 'Dialogue. Unrecognised name.')]);
    const result = await extractPdfText(env.args);
    assert.equal(result.tasks.length, 1);
    assert.equal(env.state.calls.length, 1);
  }
});

test('truncated, malformed, empty and old page-protocol responses fail without paid retries', async () => {
  for (const [makeResponse, hint] of [
    [() => response('partial', 'length'), 'pdf_truncated'],
    [() => response('{"title":'), 'pdf_invalid'],
    [() => response({ title: 'Old format', pages: [] }), 'pdf_invalid'],
    [() => response(payload([])), 'no_text'],
    [() => response(payload([task('Hello.')] ), 'content_filter'), 'pdf_invalid'],
    [() => new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] })), 'pdf_invalid'],
  ]) {
    const env = fixture(['Hello.'], [], { fetch: async () => makeResponse() });
    await assert.rejects(extractPdfText(env.args), error => error instanceof ProviderError && error.hint === hint);
    assert.equal(env.state.calls.length, 1);
    assert.equal(env.state.closed, 1);
  }
});

test('authentication failures preserve their category and never retry the segmentation call', async () => {
  const env = fixture(['A complete paragraph.'], [], { fetch: async () => new Response('Private provider details', { status: 401 }) });
  await assert.rejects(extractPdfText(env.args), error => error.category === 'auth');
  assert.equal(env.state.calls.length, 1);
  assert.equal(env.state.closed, 1);
});

test('the overall deadline cancels the one LLM request and cleans local extraction resources', async () => {
  const env = fixture(['A spoken paragraph.'], [], { fetch: request => new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }) });
  await assert.rejects(extractPdfText({ ...env.args, extractionTimeoutMs: 20 }), error => error.hint === 'pdf_timeout');
  assert.equal(env.state.calls.length, 1);
  assert.ok(env.state.calls[0].signal.aborted);
  assert.equal(env.state.closed, 1);
});

test('cancellation before work, during local OCR or during the one request releases resources', async () => {
  const before = new AbortController(); before.abort();
  const untouched = fixture(['Hello.'], []);
  await assert.rejects(extractPdfText({ ...untouched.args, signal: before.signal }), error => error.category === 'network');
  assert.equal(untouched.state.opened, 0);
  const rendering = new AbortController();
  const local = fixture(['First.', 'Second.'], [], { render: async () => {
    rendering.abort(); throw new DOMException('Aborted', 'AbortError');
  } });
  await assert.rejects(extractPdfText({ ...local.args, signal: rendering.signal }), error => error.category === 'network');
  assert.equal(local.state.calls.length, 0); assert.equal(local.state.closed, 1);
  const remote = new AbortController();
  const env = fixture(['Hello.'], [], { fetch: request => new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    queueMicrotask(() => remote.abort());
  }) });
  await assert.rejects(extractPdfText({ ...env.args, signal: remote.signal }), error => error.category === 'network');
  assert.equal(env.state.closed, 1);
});

test('invalid page counts, missing OCR and local failures cause no outbound request or path leak', async () => {
  for (const pageCount of [0, 101]) {
    const env = fixture(['Hello.'], [], { pageCount });
    await assert.rejects(extractPdfText(env.args), error => error.hint === (pageCount ? 'pdf_page_limit' : 'pdf_invalid'));
    assert.equal(env.state.calls.length, 0); assert.equal(env.state.closed, 1);
  }
  for (const render of [
    async () => { throw new Error('/private/user/document.pdf failed'); },
    async number => ({ pageNumber: number + 1, ocrText: 'Wrong page.' }),
    async number => ({ pageNumber: number, ocrText: undefined }),
    async number => ({ pageNumber: number, ocrText: 'A'.repeat(128 * 1024 + 1) }),
  ]) {
    const env = fixture(['Hello.'], [], { render });
    await assert.rejects(extractPdfText(env.args), error => error.hint === 'pdf_render' && !error.message.includes('/private'));
    assert.equal(env.state.calls.length, 0); assert.equal(env.state.closed, 1);
  }
  const missingKey = fixture(['Hello.'], []);
  await assert.rejects(extractPdfText({ ...missingKey.args, settings: loadSettings({}).settings }), error => error.category === 'auth');
  assert.equal(missingKey.state.opened, 0);
});

test('extracted text and final chapter length limits remain bounded', async () => {
  const oversized = fixture(['A'.repeat(50_001)], []);
  await assert.rejects(extractPdfText(oversized.args), error => error.hint === 'pdf_too_long');
  assert.equal(oversized.state.calls.length, 0);
  const largeTasks = fixture(['Hello.'], [task('A'.repeat(50_001))]);
  await assert.rejects(extractPdfText(largeTasks.args), error => error.hint === 'pdf_too_long');
});

test('upload extraction needs no key, makes zero model calls and defaults to the PDF filename', async () => {
  const env = fixture(['Host:\n(00:00)\nThe full local paragraph.'], []);
  const result = await extractPdfLocally({ ...env.args, settings: loadSettings({}).settings, filename: 'My episode.pdf' });
  assert.equal(result.title, 'My episode.pdf');
  assert.equal(result.extractionText, 'Host:\n(00:00)\nThe full local paragraph.');
  assert.deepEqual(result.coverage, { pageCount: 1, processedPages: 1 });
  assert.equal('tasks' in result, false);
  assert.equal(env.state.calls.length, 0);
  assert.equal(env.state.closed, 1);
});

test('explicit Send structures edited text and generates one bounded recognition context', async () => {
  const text = 'New Host:\n(00:27)\nThe user corrected every spoken word.';
  const tasks = [task('The user corrected every spoken word.', 'New Host', '00:27')];
  let sent;
  const result = await structurePdfText({
    settings, extractionText: text, filename: 'Original filename.pdf',
    fetch: async (_url, request) => {
      sent = JSON.parse(request.body);
      return response({ ...payload(tasks), title: 'Ignore this invented title', recognitionContext: 'context '.repeat(350) });
    },
  });
  assert.ok(sent.messages[1].content.includes(text));
  assert.deepEqual(result.tasks, tasks);
  assert.equal(result.title, 'Original filename.pdf');
  assert.equal(result.recognitionContext.split(/\s+/u).length, 300);
  assert.equal(result.extractionText, text);
});

test('Send rejects missing context and copied task answers before issuing a usable result', async () => {
  const text = 'Host:\n(00:00)\nNever place this entire answer in the recognition background.';
  const tasks = [task('Never place this entire answer in the recognition background.', 'Host', '00:00')];
  for (const output of [{ tasks }, { tasks, recognitionContext: '' }, { tasks, recognitionContext: 42 }, { tasks, recognitionContext: tasks[0].text }]) {
    let calls = 0;
    await assert.rejects(structurePdfText({
      settings, extractionText: text, fetch: async () => { calls++; return response(output); },
    }), error => error.hint === 'pdf_context_invalid');
    assert.equal(calls, 1, 'invalid context must not trigger another paid request');
  }
});

test('Send rejects a six-word name and affiliation excerpt but accepts isolated spelling hints', async () => {
  const tasks = [task('Our guest is Jordan Vale, a professor at Northbridge Business School, studying everyday conversation.', 'Host', '00:00')];
  const extractionText = script(tasks);
  const copied = 'Topic: social interaction.\nNames: Jordan Vale, a professor at Northbridge Business School.\nKey terms: conversation.';
  await assert.rejects(structurePdfText({
    settings, extractionText, fetch: async () => response({ tasks, recognitionContext: copied }),
  }), error => error.hint === 'pdf_context_invalid');
  const safe = 'Topic: informal rapport; conversational creativity.\nNames: Jordan Vale.\nKey terms: everyday conversation; studying.';
  const result = await structurePdfText({
    settings, extractionText, fetch: async () => response({ tasks, recognitionContext: safe }),
  });
  assert.equal(result.recognitionContext, safe);
  assert.deepEqual(result.tasks, tasks);
});
