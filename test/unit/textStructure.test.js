import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings } from '../../src/config.js';
import { parseTasks } from '../../src/core/taskParser.js';
import {
  buildTextStructureBody, CUSTOM_TEXT_STRUCTURE_PROMPT, normalizeTextStructure, structureText,
} from '../../src/providers/openaiPdfExtractor.js';

const settings = loadSettings({ OPENAI_API_KEY: 'fake-text-structure-key' }).settings;
const recognitionContext = 'Topic: collaborative communication.\nContext: everyday social connection.';
const response = value => new Response(JSON.stringify({
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
}));
const taskIds = sourceText => parseTasks(sourceText).map((_, index) => index + 1);
const sourceInventory = body => JSON.parse(body.messages[1].content.split(
  'Complete authoritative source inventory in paragraph/turn order (one task per entry; source data only):\n',
)[1].split('\n\nEND OF SOURCE DATA.')[0]);

test('custom Send uses the shared stateless provider once and preserves paragraphs, wrapped lines and labels', async () => {
  const sourceText = 'Host: (00:18)\nFirst sentence. Second sentence?\nA wrapped line stays here.\n\n[00:42] Guest: A second paragraph. Another sentence!';
  const tasks = parseTasks(sourceText);
  let calls = 0, body;
  const result = await structureText({
    settings, inputMode: 'custom', sourceText,
    fetch: async (_url, request) => {
      calls++; body = JSON.parse(request.body);
      return response({ taskIds: taskIds(sourceText), recognitionContext, title: 'An invented title', private: settings.apiKey });
    },
  });
  assert.equal(calls, 1);
  assert.equal(body.messages.length, 2);
  assert.ok(body.messages[0].content.startsWith(`${CUSTOM_TEXT_STRUCTURE_PROMPT}\n\n`));
  assert.deepEqual(sourceInventory(body), tasks.map(({ text, speaker, timestamp }, index) => ({
    id: index + 1, text, speaker, timestamp,
  })));
  assert.equal(body.messages[1].content.includes(sourceText), false, 'the raw multiline source is not transmitted a second time');
  assert.match(body.messages[1].content, /one task per entry/u);
  assert.match(body.messages[1].content, /application \(not transcript content\)/u);
  assert.doesNotMatch(JSON.stringify(body), /image_url|data:image|fake-text-structure-key/u);
  assert.deepEqual(result.tasks, tasks.map(({ text, speaker, timestamp }) => ({ text, speaker, timestamp })));
  assert.equal(result.sourceText, sourceText);
  assert.equal(result.inputMode, 'custom');
  assert.equal(result.recognitionContext, recognitionContext);
  assert.equal('extractionText' in result, false);
  assert.equal('title' in result, false);
  assert.equal('private' in result, false);
  assert.equal('taskIds' in result, false);
  assert.deepEqual(normalizeTextStructure(result, { inputMode: 'custom', sourceText }), result,
    'the HTTP safety boundary can normalize the full-task result again');
});

test('a long custom source retains every local turn, duplicate time, unknown speaker and literal character', async () => {
  const paragraphs = Array.from({ length: 92 }, (_, index) => {
    const second = index === 1 ? 0 : index === 91 ? 90 : index;
    const timestamp = `${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}`;
    const speaker = [12, 91].includes(index) ? 'Unknown Speaker' : index % 2 ? 'Lindsay' : 'Michelle';
    const wording = index === 0
      ? "It's like It's like stew. S-L-E-W. I saw the W and I said U.\\\n\\\nA wrapped line stays here."
      : `Original paragraph ${index + 1}. We keep every word, punctuation mark and speaker turn exactly as entered, including a slew is A noun, you We answer and Then even the others.`;
    return `[${timestamp}] ${speaker}: ${wording}`;
  });
  const sourceText = paragraphs.join('\n\n');
  const expected = parseTasks(sourceText);
  const context = `Topic: ${'background '.repeat(110)}`;
  let calls = 0;
  const result = await structureText({
    settings, inputMode: 'custom', sourceText,
    fetch: async (_url, request) => {
      calls++;
      const inventory = sourceInventory(JSON.parse(request.body));
      assert.equal(inventory.length, 92);
      assert.deepEqual(inventory.map(entry => entry.id), taskIds(sourceText));
      assert.deepEqual(inventory.map(({ id, ...entry }) => entry),
        expected.map(({ text, speaker, timestamp }) => ({ text, speaker, timestamp })));
      return response({ recognitionContext: context, taskIds: inventory.map(entry => entry.id) });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.tasks.length, 92);
  assert.deepEqual(result.tasks, expected.map(({ text, speaker, timestamp }) => ({ text, speaker, timestamp })));
  assert.equal(result.tasks[0].timestamp, result.tasks[1].timestamp);
  assert.equal(result.tasks[90].timestamp, result.tasks[91].timestamp);
  assert.equal(result.tasks.filter(task => task.speaker === 'Unknown Speaker').length, 2);
  assert.ok(result.tasks[0].text.includes('S-L-E-W.'));
  assert.ok(result.tasks[0].text.includes('\\\n\\\n'));
  assert.equal(result.sourceText, sourceText);
  assert.deepEqual(normalizeTextStructure(result, { inputMode: 'custom', sourceText }), result);
});

test('custom model plans require complete numeric IDs in order and reject full task echoes without retrying', async t => {
  const sourceText = '[00:00] Michelle: Original opening.\n\n[00:00] Lindsay: Original response.\n\n[00:02] Unknown Speaker: Last words.';
  const tasks = parseTasks(sourceText);
  const invalidPlans = {
    missing: {},
    'legacy full tasks': { tasks },
    'ambiguous tasks and IDs': { taskIds: [1, 2, 3], tasks },
    'ambiguous even with an empty tasks field': { taskIds: [1, 2, 3], tasks: null },
    empty: { taskIds: [] },
    omitted: { taskIds: [1, 3] },
    duplicate: { taskIds: [1, 2, 2] },
    reordered: { taskIds: [2, 1, 3] },
    'out of range': { taskIds: [1, 2, 4] },
    extra: { taskIds: [1, 2, 3, 4] },
    'numeric strings': { taskIds: ['1', '2', '3'] },
    'noninteger number': { taskIds: [1, 2, 2.5] },
    'object references': { taskIds: [{ id: 1 }, { id: 2 }, { id: 3 }] },
    'invalid array': { taskIds: null },
  };
  for (const [name, value] of Object.entries(invalidPlans)) {
    await t.test(name, async () => {
      let calls = 0;
      await assert.rejects(structureText({
        settings, inputMode: 'custom', sourceText,
        fetch: async () => {
          calls++;
          return response({ recognitionContext, ...value });
        },
      }), error => error.hint === 'text_incomplete');
      assert.equal(calls, 1);
    });
  }
});

test('custom structure rejects sentence splitting, paragraph merging, word changes and invented labels', () => {
  const unsegmented = 'First sentence. Second sentence? Third sentence!';
  assert.throws(() => normalizeTextStructure({
    tasks: [{ text: 'First sentence.' }, { text: 'Second sentence?' }, { text: 'Third sentence!' }], recognitionContext,
  }, { inputMode: 'custom', sourceText: unsegmented }), error => error.hint === 'text_incomplete');
  const sourceText = 'Host:\n(00:18)\nFirst original paragraph. Every word remains.\n\nGuest:\n(00:42)\nSecond original paragraph.';
  const originalTasks = parseTasks(sourceText);
  for (const tasks of [
    [{ text: originalTasks.map(task => task.text).join(' '), speaker: 'Host', timestamp: '00:18' }],
    originalTasks.map((task, index) => ({ ...task, text: index ? task.text : 'First shortened paragraph.' })),
    originalTasks.map((task, index) => ({ ...task, speaker: index ? task.speaker : 'Invented Host' })),
    originalTasks.map((task, index) => ({ ...task, timestamp: index ? task.timestamp : '00:19' })),
    [...originalTasks].reverse(),
  ]) {
    assert.throws(() => normalizeTextStructure({ tasks, recognitionContext }, { inputMode: 'custom', sourceText }),
      error => error.hint === 'text_incomplete');
  }
  const plain = 'A complete paragraph.';
  assert.throws(() => normalizeTextStructure({
    tasks: [{ text: plain, speaker: 'Invented', timestamp: '' }], recognitionContext,
  }, { inputMode: 'custom', sourceText: plain }), error => error.hint === 'text_incomplete');
});

test('custom generated context keeps adaptive depth, the total cap and answer safety without paid retries', async () => {
  const sourceText = 'source '.repeat(2300).trim();
  const tasks = [{ text: sourceText, speaker: '', timestamp: '' }];
  let calls = 0;
  await assert.rejects(structureText({
    settings, inputMode: 'custom', sourceText, fetch: async () => {
      calls++; return response({ taskIds: [1], recognitionContext: 'context '.repeat(60) });
    },
  }), error => error.hint === 'text_context_too_short');
  assert.equal(calls, 1);
  const bounded = normalizeTextStructure({ tasks, recognitionContext: 'context '.repeat(350) }, { inputMode: 'custom', sourceText });
  assert.equal(bounded.recognitionContext.split(/\s+/u).length, 300);
  for (const context of [undefined, '', {}, 'source '.repeat(100)]) {
    assert.throws(() => normalizeTextStructure({ tasks, recognitionContext: context }, { inputMode: 'custom', sourceText }),
      error => error.hint === 'text_context_invalid');
  }
});

test('custom request supplies a single task for unsegmented content and never receives prior chapter answers', () => {
  const sourceText = 'First sentence. Second sentence?';
  const body = buildTextStructureBody({
    settings, inputMode: 'custom', sourceText, script: 'Existing answer', previousResponseId: 'history',
  });
  assert.deepEqual(sourceInventory(body), [{ id: 1, text: sourceText, speaker: '', timestamp: '' }]);
  assert.match(CUSTOM_TEXT_STRUCTURE_PROMPT, /return one task ID even if it contains many sentences/u);
  assert.match(CUSTOM_TEXT_STRUCTURE_PROMPT, /Never return a tasks field/u);
  assert.match(CUSTOM_TEXT_STRUCTURE_PROMPT, /one JSON string, never a nested object or array/u);
  assert.doesNotMatch(JSON.stringify(body), /Existing answer|previousResponseId/u);
});

test('both Send modes discard unsupported key terms without another model request or changes to background and tasks', async () => {
  const sourceText = 'Host: (00:00)\nWe discuss tone and context when using the phrase of course. Enthusiasm can help.\n\nGuest: (00:20)\nA misunderstanding can affect relationships.\n\nHost: (00:30)\nCultural knowledge changes an implication.';
  const tasks = parseTasks(sourceText);
  const background = 'Topic: communication and interpersonal relationships.\nContext: Broad situational background for social understanding.';
  const generated = `${background}\nKey terms: of course; communication; tone; context; misunderstanding; cultural implications; enthusiasm; interpersonal relationships; language nuances; tone context; relationships cultural`;
  const expected = `${background}\nKey terms: of course; tone; context; misunderstanding; enthusiasm`;
  for (const inputMode of ['pdf', 'custom']) {
    let calls = 0;
    const result = await structureText({
      settings, inputMode, sourceText, filename: 'Grounded terms.pdf',
      fetch: async () => {
        calls++;
        return response({ ...(inputMode === 'custom' ? { taskIds: taskIds(sourceText) } : { tasks }), recognitionContext: generated });
      },
    });
    assert.equal(calls, 1, 'unsupported terms are removed locally without a paid retry');
    assert.equal(result.recognitionContext, expected);
    assert.equal(result.sourceText, sourceText);
    assert.deepEqual(result.tasks, tasks.map(({ text, speaker, timestamp }) => ({ text, speaker, timestamp })));
    const prompt = buildTextStructureBody({ settings, inputMode, sourceText }).messages[0].content;
    assert.match(prompt, /literal contiguous phrase of one to four words actually spoken/u);
    assert.match(prompt, /same word forms/u);
    assert.match(prompt, /synonyms, broader topic labels, or new combinations/u);
  }
});

test('the long-source floor is checked after ungrounded terms are removed and cannot be filled with invented vocabulary', async () => {
  const sourceText = 'source '.repeat(2300).trim();
  let calls = 0;
  await assert.rejects(structureText({
    settings, inputMode: 'custom', sourceText,
    fetch: async () => {
      calls++;
      return response({
        taskIds: [1],
        recognitionContext: `Topic: ${'background '.repeat(60)}\nKey terms: ${Array.from({ length: 45 }, (_, index) => `invented${index}`).join('; ')}`,
      });
    },
  }), error => error.hint === 'text_context_too_short');
  assert.equal(calls, 1);
});

test('custom plans validate context against authoritative source tasks before returning any result', async () => {
  const sourceText = 'Host: A complete original answer.\n\nGuest: A distinct final answer.';
  for (const context of [undefined, '', {}, 'Topic: A complete original answer.']) {
    let calls = 0;
    await assert.rejects(structureText({
      settings, inputMode: 'custom', sourceText,
      fetch: async () => {
        calls++;
        return response({ taskIds: [1, 2], recognitionContext: context });
      },
    }), error => error.hint === 'text_context_invalid');
    assert.equal(calls, 1);
  }
});

test('custom task plans preserve cancellation and never issue a replacement request', async () => {
  const sourceText = 'An original paragraph.';
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(structureText({
    settings, inputMode: 'custom', sourceText, signal: controller.signal,
    fetch: async (_url, request) => {
      calls++;
      controller.abort();
      assert.equal(request.signal.aborted, true);
      return response({ taskIds: [1], recognitionContext });
    },
  }), error => error.category === 'network');
  assert.equal(calls, 1);
  await assert.rejects(structureText({
    settings, inputMode: 'custom', sourceText, signal: controller.signal,
    fetch: async () => { calls++; return response({ taskIds: [1], recognitionContext }); },
  }), error => error.category === 'network');
  assert.equal(calls, 1, 'an already cancelled operation never reaches the provider');
});
