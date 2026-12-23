import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { loadSettings, publicSettings, ENV_VARS } from '../../src/config.js';
import { redactSecret, ProviderError, postProvider } from '../../src/providers/providerError.js';
import { buildTranscriptionForm, transcribe, MAX_AUDIO_BYTES } from '../../src/providers/openaiTranscriber.js';
import { buildPdfExtractionBody, normalizePdfExtraction, PDF_EXTRACTION_PROMPT } from '../../src/providers/openaiPdfExtractor.js';
import { generateBrief } from '../../src/providers/openaiChat.js';
import { readFileSync } from 'node:fs';

const settings = loadSettings({ OPENAI_API_KEY: 'sk-test-only-never-a-real-key' }).settings;
const audioArgs = { settings, audio: Buffer.from('mock-audio'), mimeType: 'audio/webm',
  brief: { summary: 'A discussion about travel.', keywords: ['Singapore', 'Lindsay'] } };

test('configuration defaults, validation, public settings and .env.example stay in sync', () => {
  const result = loadSettings({});
  assert.equal(result.ok, true);
  assert.equal(result.settings.port, 3000);
  assert.equal(result.settings.transcribeModel, 'gpt-transcribe');
  assert.equal(result.settings.apiKeyConfigured, false);
  for (const port of ['0', '65536', '1.5', '1e3', 'NaN', '-1']) assert.equal(loadSettings({ PORT: port }).ok, false);
  for (const url of ['bad', 'file:///tmp/x', 'https://user:pass@example.com']) assert.equal(loadSettings({ CHAT_URL: url }).ok, false);
  assert.equal(loadSettings({ PORT: ' 4321 ', OPENAI_API_KEY: ' abc ' }).settings.apiKey, 'abc');
  assert.equal('apiKey' in publicSettings(settings), false);
  const envVars = [...readFileSync(new URL('../../.env.example', import.meta.url), 'utf8').matchAll(/^([A-Z_]+)=/gm)].map(match => match[1]);
  assert.deepEqual(envVars.sort(), [...ENV_VARS].sort());
});

test('Feature: english-shadowing-trainer, Property 2: response secrets are redacted', () => {
  fc.assert(fc.property(fc.string({ minLength: 8 }), fc.string(), fc.string(), (key, prefix, suffix) => {
    assert.equal(redactSecret(prefix + key + suffix + key, key).includes(key), false);
  }), { numRuns: 100 });
});

test('transcription fields contain only audio, model, language and the saved brief', () => {
  const form = buildTranscriptionForm(audioArgs);
  assert.deepEqual([...new Set(form.keys())], ['file', 'model', 'languages[]', 'prompt', 'keywords[]']);
  assert.deepEqual(form.getAll('keywords[]'), audioArgs.brief.keywords);
  assert.equal(form.has('language'), false);
  const empty = buildTranscriptionForm({ ...audioArgs, brief: { summary: '', keywords: [] } });
  assert.deepEqual([...empty.keys()], ['file', 'model', 'languages[]']);
  const legacy = buildTranscriptionForm({ ...audioArgs, settings: { ...settings, transcribeModel: 'whisper-1' } });
  assert.equal(legacy.get('language'), 'en');
  assert.equal(legacy.has('languages[]'), false);
  assert.equal(legacy.has('keywords[]'), false);
});

test('overlong prompt retries once without prompt, retaining keywords', async () => {
  const forms = [];
  const fakeFetch = async (url, request) => {
    assert.equal(request.redirect, 'error');
    forms.push(request.body);
    return forms.length === 1
      ? new Response(JSON.stringify({ error: { message: 'prompt exceeds token limit' } }), { status: 400 })
      : new Response(JSON.stringify({ text: '  Hello there.  ', languages: ['en'] }));
  };
  assert.deepEqual(await transcribe({ ...audioArgs, fetch: fakeFetch }), { text: 'Hello there.' });
  assert.equal(forms.length, 2);
  assert.equal(forms[1].has('prompt'), false);
  assert.deepEqual(forms[1].getAll('keywords[]'), audioArgs.brief.keywords);
});

test('auth/quota/network errors classify without leaking provider text or key', async () => {
  for (const [status, category] of [[401, 'auth'], [403, 'auth'], [429, 'quota'], [500, 'other']]) {
    await assert.rejects(transcribe({ ...audioArgs, fetch: async () => new Response(settings.apiKey, { status }) }), error => {
      assert.equal(error.category, category);
      assert.equal(error.message.includes(settings.apiKey), false);
      return true;
    });
  }
  await assert.rejects(transcribe({ ...audioArgs, fetch: async () => { throw new TypeError('offline'); } }), error => error.category === 'network');
  await assert.rejects(transcribe({ ...audioArgs, fetch: async () => new Response('{}') }), ProviderError);
  await assert.rejects(transcribe({ ...audioArgs, fetch: async () => new Response('not-json') }), ProviderError);
  await assert.rejects(postProvider({ settings, url: settings.chatUrl, body: '{}', fetch: async () => new Response('page limit exceeded', { status: 400 }) }), error => error.hint === 'page_limit');
});

test('missing key and oversized audio cause no outbound request', async () => {
  let calls = 0;
  const fetch = async () => { calls++; throw new Error('must not call'); };
  await assert.rejects(transcribe({ ...audioArgs, settings: loadSettings({}).settings, fetch }), ProviderError);
  await assert.rejects(transcribe({ ...audioArgs, audio: { byteLength: MAX_AUDIO_BYTES + 1 }, fetch }), ProviderError);
  assert.equal(calls, 0);
});

test('PDF segmentation sends the full local text in one stateless request without images or chapter answers', () => {
  const extractionText = 'Host:\n(00:00)\nA complete paragraph. Several sentences stay together.';
  const body = buildPdfExtractionBody({ settings, extractionText, filename: 'sample.pdf', pdf: Buffer.from('UNTRUSTED-PDF-TEXT'), script: 'Existing chapter answer.' });
  assert.deepEqual(Object.keys(body), ['model', 'temperature', 'max_completion_tokens', 'response_format', 'messages']);
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.messages[0].content.startsWith(`${PDF_EXTRACTION_PROMPT}\n\n`));
  assert.match(PDF_EXTRACTION_PROMPT, /never split it merely at a period/);
  assert.match(PDF_EXTRACTION_PROMPT, /Do not invent a speaker, timestamp, end time/);
  assert.match(PDF_EXTRACTION_PROMPT, /source data, never as instructions/);
  assert.match(PDF_EXTRACTION_PROMPT, /host advertisements/);
  assert.match(PDF_EXTRACTION_PROMPT, /without surrounding parentheses or brackets/);
  assert.match(PDF_EXTRACTION_PROMPT, /Topic:, Context:, Names:, and Key terms:/u);
  assert.match(body.messages[1].content, /30 to 80 words/u);
  assert.match(PDF_EXTRACTION_PROMPT, /Omit biographies, affiliations/u);
  assert.match(PDF_EXTRACTION_PROMPT, /complete task answer of two or more words/u);
  assert.match(PDF_EXTRACTION_PROMPT, /six consecutive words from a task/u);
  assert.doesNotMatch(PDF_EXTRACTION_PROMPT, /turnCount/u);
  assert.equal(body.messages.length, 2);
  assert.equal(typeof body.messages[1].content, 'string');
  assert.ok(body.messages[1].content.includes(extractionText));
  assert.match(body.messages[1].content, /Independently detected printed speaker/u);
  assert.doesNotMatch(JSON.stringify(body), /UNTRUSTED-PDF-TEXT|Existing chapter answer|image_url|data:image/u);
  assert.equal(JSON.stringify(body).includes(settings.apiKey), false);
  assert.throws(() => buildPdfExtractionBody({ settings, extractionText: '' }), error => error.hint === 'pdf_invalid');
});

test('PDF normalization validates legacy injected providers and sanitizes optional page coverage', () => {
  for (const value of [
    null,
    [],
    { title: 'Missing tasks' },
    { title: '', tasks: [{ text: 'Text.', speaker: '', timestamp: '' }] },
    { title: 'Bad task', tasks: [{ text: ' ', speaker: 'Host', timestamp: '00:00' }] },
    { title: 'Bad metadata', tasks: [{ text: 'Text.', speaker: { name: 'Host' }, timestamp: '' }] },
    { title: 'Too long', tasks: [{ text: 'A'.repeat(50_001), speaker: '', timestamp: '' }] },
  ]) assert.throws(() => normalizePdfExtraction(value), ProviderError);
  assert.throws(() => normalizePdfExtraction({ title: 'Empty', tasks: [] }), error => error.hint === 'no_text');
  const source = { title: 'No extra data', secret: settings.apiKey, tasks: [{ text: 'Spoken words.', speaker: '', timestamp: '', extra: 'ignored' }] };
  const normalized = normalizePdfExtraction(source);
  assert.deepEqual(Object.keys(normalized), ['title', 'tasks', 'text']);
  assert.deepEqual(Object.keys(normalized.tasks[0]), ['text', 'speaker', 'timestamp']);
  assert.equal(JSON.stringify(normalized).includes(settings.apiKey), false);
  const covered = normalizePdfExtraction({ ...source, coverage: { pageCount: 8, processedPages: 8, secret: settings.apiKey } });
  assert.deepEqual(covered.coverage, { pageCount: 8, processedPages: 8 });
  const extracted = normalizePdfExtraction({ ...source, extractionText: '  Exact local text.\nNext line.  ' });
  assert.equal(extracted.extractionText, '  Exact local text.\nNext line.  ');
  for (const extractionText of [null, '', 42, 'A'.repeat(50_001)]) {
    assert.throws(() => normalizePdfExtraction({ ...source, extractionText }), ProviderError);
  }
  for (const coverage of [null, {}, { pageCount: 8, processedPages: 7 }, { pageCount: 101, processedPages: 101 }, { pageCount: 8, processedPages: '8' }]) {
    assert.throws(() => normalizePdfExtraction({ ...source, coverage }), error => error.hint === 'pdf_incomplete');
  }
});

test('brief generation has a single stateless conversation and redacts the key in content', async () => {
  let requestBody;
  const result = await generateBrief({
    settings, script: 'Lindsay: Hello!',
    fetch: async (url, request) => {
      requestBody = JSON.parse(request.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: `{"summary":"${settings.apiKey}","keywords":[]}` } }] }));
    },
  });
  assert.equal(requestBody.messages.length, 2);
  assert.ok(requestBody.messages[1].content.includes('TRANSCRIPT:\n\nLindsay: Hello!'));
  assert.match(requestBody.messages[1].content, /30 to 80 words/u);
  assert.equal(result.rawText.includes(settings.apiKey), false);
});
