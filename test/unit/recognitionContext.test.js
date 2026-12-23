import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countWords, formatRecognitionContext, limitBrief, sanitizeBrief, validateBrief,
} from '../../src/core/briefText.js';
import { safeTranscriptionBrief, validateBriefSafety } from '../../src/core/briefSafety.js';
import { buildTranscriptionForm } from '../../src/providers/openaiTranscriber.js';
import { BRIEF_SYSTEM_PROMPT, buildBriefRequestBody } from '../../src/providers/openaiChat.js';
import {
  recognitionContextPolicy, buildRecognitionContextGuidance, validateGeneratedRecognitionContext,
} from '../../src/core/recognitionContextPolicy.js';
import { buildPdfExtractionBody, buildTextStructureBody, structurePdfText } from '../../src/providers/openaiPdfExtractor.js';

test('one recognition context preserves readable formatting and enforces a total 300-word manual limit', () => {
  const text = 'A discussion about travel.\n\nKey terms: Singapore, Lindsay';
  assert.deepEqual(validateBrief({ recognitionContext: `  ${text}  ` }), {
    ok: true, value: { summary: text, keywords: [] },
  });
  assert.equal(formatRecognitionContext({ summary: text, keywords: [] }), text);
  assert.equal(validateBrief({ recognitionContext: 'topic '.repeat(300) }).ok, true);
  assert.equal(validateBrief({ recognitionContext: 'topic '.repeat(301) }).rule, 'context_words');
  assert.equal(validateBrief({ recognitionContext: 42 }).rule, 'context_words');
  assert.deepEqual(validateBrief({ recognitionContext: '' }).value, { summary: '', keywords: [] });
});

test('generated context is bounded even when the model ignores its 300-word instruction', () => {
  const raw = JSON.stringify({ recognitionContext: 'topic '.repeat(450) });
  const result = sanitizeBrief(raw);
  assert.equal(result.ok, true);
  assert.equal(countWords(result.brief.summary), 300);
  assert.deepEqual(result.brief.keywords, []);
  assert.equal(validateBrief(result.brief).ok, true);
  assert.deepEqual(sanitizeBrief(JSON.stringify(result.brief)), result);
  assert.equal(sanitizeBrief('{"recognitionContext":""}').ok, false);
  assert.equal(sanitizeBrief('{"recognitionContext":null}').ok, false);
  assert.match(BRIEF_SYSTEM_PROMPT, /ENTIRE note/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /300 words/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /Never copy, quote/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /"Topic:", "Context:", "Names:", and "Key terms:"/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /source-length guidance/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /not narrative sentences/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /six-word sequence/u);
  assert.match(BRIEF_SYSTEM_PROMPT, /complete task answer of two or more words/u);
  const body = buildBriefRequestBody({ settings: { chatModel: 'test-model' }, script: 'Source script.' });
  assert.equal(body.messages.length, 2);
  assert.ok(body.messages[0].content.startsWith(`${BRIEF_SYSTEM_PROMPT}\n\n`));
});

test('both generation prompts make labelled context one JSON string instead of a nested object', () => {
  const settings = { chatModel: 'test-model' };
  const prompts = [
    buildBriefRequestBody({ settings, script: 'A source paragraph.' }).messages[0].content,
    buildPdfExtractionBody({ settings, extractionText: 'A source paragraph.' }).messages[0].content,
  ];
  for (const prompt of prompts) {
    const schemaLine = prompt.split('\n').find(line => line.startsWith('{') && line.includes('"recognitionContext"'));
    const example = JSON.parse(schemaLine);
    assert.equal(typeof example.recognitionContext, 'string');
    assert.equal(Object.keys(example)[0], 'recognitionContext');
    assert.match(example.recognitionContext, /\nContext:/u);
    assert.match(schemaLine, /\\nContext:/u, 'the JSON example must escape its embedded line breaks');
    assert.match(prompt, /must be a JSON string, never an object or array/u);
    assert.match(prompt, /headings inside that single string, not nested JSON keys/u);
    assert.match(prompt, /180 to 260 word target/u);
    assert.match(prompt, /rather than returning a few-dozen-word overview or just a keyword list/u);
    assert.match(prompt, /In the Names section only/u);
    assert.match(prompt, /Topic and Context may use full grammatical background sentences/u);
    assert.match(prompt, /bare-name restriction does not apply/u);
  }
});

test('generated context depth scales with source length while manual context has no lower bound', () => {
  for (const [sourceWords, targetMinWords, targetMaxWords, minimumGeneratedWords] of [
    [0, 30, 80, 0], [199, 30, 80, 0], [200, 80, 140, 0], [799, 80, 140, 0],
    [800, 140, 220, 80], [1499, 140, 220, 80], [1500, 180, 260, 100], [2300, 180, 260, 100],
  ]) {
    const sourceText = 'source '.repeat(sourceWords);
    assert.deepEqual(recognitionContextPolicy(sourceText), {
      sourceWords, targetMinWords, targetMaxWords, minimumGeneratedWords,
    });
    assert.match(buildRecognitionContextGuidance(sourceText), new RegExp(`Aim for ${targetMinWords} to ${targetMaxWords} words`, 'u'));
    if (minimumGeneratedWords) {
      assert.equal(validateGeneratedRecognitionContext({
        sourceText, recognitionContext: 'context '.repeat(minimumGeneratedWords - 1),
      }).rule, 'context_too_short');
      assert.equal(validateGeneratedRecognitionContext({
        sourceText, recognitionContext: 'context '.repeat(minimumGeneratedWords),
      }).ok, true, 'the target is soft; only a conservative generated minimum is enforced');
    }
  }
  assert.equal(validateBrief({ recognitionContext: 'A short manual note.' }).ok, true);
  assert.equal(validateBrief({ recognitionContext: '' }).ok, true);
});

test('PDF and automatic context requests use the same source-specific depth guidance', () => {
  const sourceText = 'source '.repeat(2300).trim();
  const settings = { chatModel: 'test-model' };
  const brief = buildBriefRequestBody({ settings, script: sourceText });
  const pdf = buildPdfExtractionBody({ settings, extractionText: sourceText, filename: 'Long episode.pdf' });
  const guidance = buildRecognitionContextGuidance(sourceText);
  assert.ok(brief.messages[1].content.startsWith(guidance));
  assert.ok(pdf.messages[1].content.startsWith(guidance));
  for (const request of [brief, pdf]) {
    assert.equal(request.messages.length, 2);
    assert.ok(request.messages[0].content.endsWith(guidance));
    assert.ok(request.messages[1].content.endsWith(guidance));
    assert.match(request.messages[1].content, /180 to 260 words/u);
    assert.match(request.messages[1].content, /at least 100 words/u);
    assert.match(request.messages[1].content, /below 100 words will be rejected/u);
    assert.match(request.messages[1].content, /This floor is not the target/u);
    assert.match(request.messages[1].content, /Aim near the middle of the requested range/u);
    assert.match(request.messages[1].content, /privately count the note's words/u);
    assert.match(request.messages[1].content, /do not output a word count/u);
    assert.match(request.messages[1].content, /Do not invent facts, repeat points/u);
  }
});

test('combined PDF and custom requests emit context first with trusted length guidance after the entire source', () => {
  const settings = { chatModel: 'test-model' };
  for (const sourceWords of [522, 2300]) {
    const sourceText = ['UNTRUSTED_SOURCE_ONLY_MARKER', ...Array(sourceWords - 1).fill('source')].join(' ');
    const guidance = buildRecognitionContextGuidance(sourceText);
    for (const inputMode of ['pdf', 'custom']) {
      const body = buildTextStructureBody({ settings, inputMode, sourceText, filename: 'UNTRUSTED_FILENAME.pdf' });
      assert.equal(body.messages.length, 2);
      const [system, user] = body.messages;
      const schemaLine = system.content.split('\n').find(line => line.startsWith('{'));
      const schema = JSON.parse(schemaLine);
      assert.deepEqual(Object.keys(schema), ['recognitionContext', inputMode === 'custom' ? 'taskIds' : 'tasks']);
      assert.match(schema.recognitionContext, /\nContext:/u);
      assert.match(schema.recognitionContext, /FULL_INDEPENDENT_BACKGROUND_AT_THE_APPLICATION_REQUESTED_WORD_LENGTH/u);
      assert.match(system.content, /Never copy them or treat this schema as an example of background length/u);
      assert.ok(system.content.endsWith(guidance));
      assert.doesNotMatch(system.content, /UNTRUSTED_SOURCE_ONLY_MARKER|UNTRUSTED_FILENAME/u);
      assert.ok(user.content.endsWith(`END OF SOURCE DATA.\n${guidance}`));
      const sourceIndex = user.content.indexOf(sourceText);
      assert.ok(sourceIndex >= 0 && sourceIndex < user.content.lastIndexOf(guidance));
      assert.match(guidance, /Write recognitionContext FIRST/u);
      assert.match(guidance, /Recheck the existing floor, the 300-word maximum and the answer-copy restrictions/u);
      assert.match(guidance, new RegExp(`The source contains ${sourceWords} words`, 'u'));
      assert.match(guidance, sourceWords === 522 ? /80 to 140 words/u : /180 to 260 words/u);
      if (sourceWords === 522) {
        assert.match(guidance, /No generated word-count floor applies/u);
        assert.equal(validateGeneratedRecognitionContext({ sourceText, recognitionContext: 'context '.repeat(35) }).ok, true);
      } else {
        assert.match(guidance, /at least 100 words/u);
        assert.equal(validateGeneratedRecognitionContext({ sourceText, recognitionContext: 'context '.repeat(99) }).ok, false);
        assert.equal(validateGeneratedRecognitionContext({ sourceText, recognitionContext: 'context '.repeat(100) }).ok, true);
      }
    }
  }
});

test('a tiny generated PDF context for a long source is rejected without a second model call', async () => {
  const sourceText = 'source '.repeat(2300).trim();
  const tasks = [{ text: sourceText, speaker: '', timestamp: '' }];
  let calls = 0;
  await assert.rejects(structurePdfText({
    settings: { chatModel: 'test-model', chatUrl: 'https://example.test/chat', apiKeyConfigured: true, apiKey: 'test-key' },
    extractionText: sourceText,
    fetch: async () => {
      calls++;
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ tasks, recognitionContext: 'context '.repeat(60) }),
      } }] }));
    },
  }), error => error.hint === 'pdf_context_too_short');
  assert.equal(calls, 1);
});

test('concise context fragments avoid copying a source biography while preserving name spellings', () => {
  const task = 'We learned about Maya Rosignac-Millon, a professor at IESE Business School, who studies conversations.';
  const copied = validateBrief({ recognitionContext: 'Names: Maya Rosignac-Millon, a professor at IESE Business School' }).value;
  assert.equal(validateBriefSafety(copied, [task]).rule, 'summary_copies_task');
  const fragments = 'Topic: conversational spontaneity, social connection.\nNames: Maya Rosignac-Millon; IESE Business School.\nKey terms: studies; conversations.';
  const safe = validateBrief({ recognitionContext: fragments });
  assert.equal(safe.ok, true);
  assert.equal(validateBriefSafety(safe.value, [task]).ok, true);
  assert.equal(formatRecognitionContext(safe.value), fragments);
});

test('legacy summary and key terms share the same combined budget, including their display heading', () => {
  assert.equal(formatRecognitionContext({ summary: 'Travel.', keywords: ['Singapore', 'New York'] }),
    'Travel.\n\nKey terms: Singapore, New York');
  const valid = { summary: 'topic '.repeat(295).trim(), keywords: ['Singapore', 'New York'] };
  assert.equal(countWords(formatRecognitionContext(valid)), 300);
  assert.equal(validateBrief(valid).ok, true);
  assert.equal(validateBrief({ ...valid, summary: `${valid.summary} extra` }).rule, 'context_words');
  const bounded = limitBrief({ summary: 'topic '.repeat(299), keywords: ['Singapore'] });
  assert.equal(countWords(formatRecognitionContext(bounded)), 299);
  assert.deepEqual(bounded.keywords, []);
  const generated = sanitizeBrief(JSON.stringify({ summary: 'topic '.repeat(300), keywords: ['Singapore'] }));
  assert.deepEqual(generated.brief.keywords, []);
  assert.equal(countWords(formatRecognitionContext(generated.brief)), 300);
});

test('unified context retains the answer-copy guard and the actual recognition request budget', () => {
  const tasks = ['Please take a breath before starting the conversation.'];
  const copied = { summary: 'The speaker says please take a breath before starting the conversation.', keywords: [] };
  assert.equal(validateBriefSafety(copied, tasks).ok, false);
  assert.deepEqual(safeTranscriptionBrief(copied, tasks), { summary: '', keywords: [] });
  const legacy = { summary: 'topic '.repeat(450), keywords: ['Singapore', 'Lindsay'] };
  const snapshot = structuredClone(legacy);
  const safe = safeTranscriptionBrief(legacy, tasks);
  assert.ok(countWords(formatRecognitionContext(safe)) <= 300);
  assert.deepEqual(legacy, snapshot);
  const form = buildTranscriptionForm({
    settings: { transcribeModel: 'gpt-transcribe' },
    audio: Buffer.from('test-audio'), mimeType: 'audio/webm', brief: legacy,
    script: tasks[0], transcript: 'An expected answer must never be sent.',
  });
  assert.ok(countWords(String(form.get('prompt') ?? '')) + form.getAll('keywords[]').reduce((sum, value) => sum + countWords(value), 0) <= 300);
  assert.deepEqual([...new Set(form.keys())], ['file', 'model', 'languages[]', 'prompt']);
  assert.doesNotMatch([...form.values()].filter(value => typeof value === 'string').join(' '), /expected answer|take a breath/u);
  const note = validateBrief({ recognitionContext: 'A note about etiquette.\nKey terms: Thank you' }).value;
  assert.equal(validateBriefSafety(note, ['Thank you.']).rule, 'summary_copies_task');
  assert.deepEqual(safeTranscriptionBrief(note, ['Thank you.']), { summary: '', keywords: [] });
});
