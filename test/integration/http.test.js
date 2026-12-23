import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { testServer } from '../helpers/testServer.js';
import { parseTasks } from '../../src/core/taskParser.js';

test('HTTP complete training loop, retry, replacement, reset, PDF and deletion', async t => {
  const transcripts = ['Hello there!', 'How are you?', 'Hello there! How are you?'];
  const calls = [];
  let briefCalls = 0;
  let structureCalls = 0;
  const fakeKey = 'sk-test-http-not-a-real-secret';
  const env = await testServer(t, { autoTranscribe: true,
    key: fakeKey,
    providers: {
      generateBrief: async () => { briefCalls++; return { rawText: JSON.stringify({ summary: 'A casual conversation.', keywords: ['Lindsay'] }) }; },
      transcribe: async args => { calls.push(args); return { text: transcripts.shift() }; },
      extractPdfLocally: async () => ({ extractionText: 'Imported transcript.', coverage: { pageCount: 1, processedPages: 1 } }),
      structureText: async ({ sourceText }) => {
        structureCalls++;
        return { tasks: parseTasks(sourceText), recognitionContext: 'A casual conversation.\n\nKey terms: Hello' };
      },
    },
  });
  const { request, json, services, baseUrl, dataDir } = env;
  const sourceText = 'Lindsay: Hello there!\n\nMichelle: How are you?';
  const review = await request('/api/text/structure', json('POST', { inputMode: 'custom', sourceText }));
  assert.equal(review.status, 200);
  let result = await request('/api/chapters', json('POST', {
    inputMode: 'custom', title: 'First song', sourceText, tasks: review.body.tasks,
    recognitionContext: review.body.recognitionContext, importId: review.body.importId,
  }));
  assert.equal(result.status, 201);
  const id = result.body.chapter.id;
  await services.awaitIdle();
  let detail = (await request(`/api/chapters/${id}`)).body;
  assert.equal(detail.items.length, 2);
  assert.equal(detail.chapter.briefStatus, 'done');
  assert.equal(structureCalls, 1);
  assert.equal(briefCalls, 0, 'creation reuses the reviewed context without another model request');
  const upload = (kind, itemId = '') => request(`/api/chapters/${id}/recordings?kind=${kind}&durationMs=2000${itemId ? `&itemId=${itemId}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.from('fake-audio-for-testing'),
  });
  result = await upload('chapter');
  assert.equal(result.status, 201);
  const firstRecording = result.body.recording.id;
  await services.awaitIdle();
  detail = (await request(`/api/chapters/${id}`)).body;
  assert.equal(detail.items[0].passed, true);
  assert.equal(detail.items[1].passed, false);
  assert.equal(detail.comparison.chapterScore, 40);
  assert.deepEqual(calls[0].brief, { summary: 'A casual conversation.\n\nKey terms: Hello', keywords: [] });
  assert.equal('script' in calls[0], false);
  const ranged = await fetch(`${baseUrl}/api/recordings/${firstRecording}/audio`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), 'fake');
  await upload('item', detail.items[1].id);
  await services.awaitIdle();
  detail = (await request(`/api/chapters/${id}`)).body;
  assert.equal(detail.items[1].passed, true);
  assert.equal(detail.comparison.chapterScore, 40);
  assert.equal(detail.practiceLog.length, 2);
  result = await upload('chapter');
  assert.equal(result.body.replacedRecordingId, firstRecording);
  await services.awaitIdle();
  detail = (await request(`/api/chapters/${id}`)).body;
  assert.equal(detail.comparison.chapterScore, 100);
  assert.ok(detail.items[1].recording);
  assert.equal((await request(`/api/recordings/${firstRecording}/audio`)).status, 404);
  assert.equal(detail.practiceLog.at(-1).recordingId, null);
  const form = new FormData();
  form.append('file', new Blob(['%PDF-mock'], { type: 'application/pdf' }), 'script.pdf');
  const filesBeforePdf = await readdir(`${dataDir}/recordings`);
  result = await request('/api/pdf/extract', { method: 'POST', body: form });
  assert.equal(result.status, 200);
  assert.equal(result.body.extractionText, 'Imported transcript.');
  assert.equal(result.body.title, 'script.pdf');
  assert.equal(typeof result.body.importId, 'string');
  assert.equal('tasks' in result.body, false);
  const structured = await request('/api/pdf/structure', json('POST', { importId: result.body.importId, extractionText: result.body.extractionText }));
  assert.equal(structured.status, 200);
  assert.deepEqual(structured.body.tasks, [{ text: 'Imported transcript.', speaker: '', timestamp: '' }]);
  assert.deepEqual(await readdir(`${dataDir}/recordings`), filesBeforePdf);
  assert.equal((await request('/api/chapters')).body.chapters.length, 1);
  result = await request(`/api/chapters/${id}`, json('PATCH', { script: 'A new sentence.' }));
  await services.awaitIdle();
  assert.equal(result.body.chapter.scriptVersion, 2);
  assert.equal(result.body.comparison, null);
  assert.ok(result.body.chapterRecording);
  assert.equal(result.body.practiceLog.length, 3);
  assert.equal(result.body.items.length, 1);
  assert.equal(result.body.items[0].recording, null);
  assert.equal(JSON.stringify(result.body).includes(fakeKey), false);
  assert.equal((await request(`/api/chapters/${id}`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await readdir(`${dataDir}/recordings`), []);
  assert.deepEqual((await request('/api/chapters')).body.chapters, []);
});

test('PDF creation retains the exact reviewed full source as a read-only reference outside ASR', async t => {
  const extractedText = '\n[00:00] Host: Notice the trees along this noisy road.\nTake a slow breath.\n\n[00:20] Guest: Today feels pleasantly calm.\n';
  const sourceText = extractedText.replace('noisy', 'quiet') + '  \n';
  const transcribeCalls = [];
  let structureCalls = 0;
  let briefCalls = 0;
  const { request, json, services } = await testServer(t, { autoTranscribe: true,
    key: 'fake-pdf-source-key',
    providers: {
      extractPdfLocally: async () => ({ extractionText: extractedText, coverage: { pageCount: 1, processedPages: 1 } }),
      structureText: async ({ sourceText: reviewed }) => {
        structureCalls++;
        return { tasks: parseTasks(reviewed), recognitionContext: 'Topic: peaceful neighborhood walks.' };
      },
      generateBrief: async () => {
        briefCalls++;
        return { rawText: JSON.stringify({ recognitionContext: 'Topic: peaceful neighborhood walks.' }) };
      },
      transcribe: async args => {
        transcribeCalls.push(args);
        return { text: 'Notice the trees.' };
      },
    },
  });
  const form = new FormData();
  form.append('file', new Blob(['%PDF-test'], { type: 'application/pdf' }), 'walk.pdf');
  const extracted = await request('/api/pdf/extract', { method: 'POST', body: form });
  assert.equal(extracted.status, 200);
  const review = await request('/api/text/structure', json('POST', {
    inputMode: 'pdf', sourceText, importId: extracted.body.importId,
  }));
  assert.equal(review.status, 200);
  const created = await request('/api/chapters', json('POST', {
    inputMode: 'pdf', title: 'A neighborhood walk', sourceText,
    tasks: review.body.tasks, recognitionContext: review.body.recognitionContext, importId: review.body.importId,
    pdfSourceText: 'This unverified alternate field must never become the stored source.',
  }));
  assert.equal(created.status, 201);
  const id = created.body.chapter.id;
  assert.equal(created.body.chapter.pdfSourceText, sourceText);
  assert.notEqual(created.body.chapter.script, sourceText, 'the full source is distinct from the task-derived script');
  assert.equal(structureCalls, 1);
  assert.equal(briefCalls, 0, 'saving the source reference does not trigger another model call');
  const renamed = await request(`/api/chapters/${id}`, json('PATCH', {
    title: 'A calm walk', pdfSourceText: 'Do not replace the import snapshot.',
  }));
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.chapter.pdfSourceText, sourceText);
  const tasks = review.body.tasks.map((task, index) => ({ ...task, text: index === 0 ? `${task.text} We can pause here.` : task.text }));
  const changed = await request(`/api/chapters/${id}`, json('PATCH', { tasks }));
  assert.equal(changed.status, 200);
  await services.awaitIdle();
  const detail = await request(`/api/chapters/${id}`);
  assert.equal(detail.body.chapter.pdfSourceText, sourceText, 'editing tasks keeps the original reviewed source reference');
  const itemId = detail.body.items[0].id;
  const recording = await request(`/api/chapters/${id}/recordings?kind=item&itemId=${itemId}&durationMs=1200`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: 'fake-source-isolation-audio',
  });
  assert.equal(recording.status, 201);
  await services.awaitIdle();
  assert.equal(transcribeCalls.length, 1);
  for (const field of ['pdfSourceText', 'sourceText', 'extractionText', 'script', 'tasks']) {
    assert.equal(Object.hasOwn(transcribeCalls[0], field), false, `${field} must stay outside the transcriber inputs`);
  }
  assert.equal(JSON.stringify(transcribeCalls[0].brief).includes(sourceText), false);
});

test('both Send modes filter invented key terms while manual saves reject them and ASR filters old notes', async t => {
  const sourceText = '[00:00] Host: Our tone changes the meaning of a reply. We show enthusiasm when we help each other.\n\n[00:20] Guest: A short explanation can prevent confusion.';
  const background = 'Topic: friendly social interaction.\nContext: An interpersonal exchange can involve subtle expectations.';
  const rawContext = `${background}\nKey terms: tone; interpersonal relationships; enthusiasm; social skills`;
  const transcribeCalls = [];
  let structureCalls = 0;
  let briefCalls = 0;
  const { request, json, services, db } = await testServer(t, { autoTranscribe: true,
    key: 'fake-grounded-terms-key',
    providers: {
      extractPdfLocally: async () => ({ extractionText: sourceText, coverage: { pageCount: 1, processedPages: 1 } }),
      structureText: async () => {
        structureCalls++;
        return { tasks: parseTasks(sourceText), recognitionContext: rawContext };
      },
      generateBrief: async () => { briefCalls++; return { rawText: JSON.stringify({ recognitionContext: rawContext }) }; },
      transcribe: async args => { transcribeCalls.push(args); return { text: 'Our tone changes.' }; },
    },
  });
  const form = new FormData();
  form.append('file', new Blob(['%PDF-test'], { type: 'application/pdf' }), 'tone.pdf');
  const local = await request('/api/pdf/extract', { method: 'POST', body: form });
  assert.equal(local.status, 200);
  const reviewed = [];
  for (const inputMode of ['custom', 'pdf']) {
    const review = await request('/api/text/structure', json('POST', {
      inputMode, sourceText, ...(inputMode === 'pdf' ? { importId: local.body.importId } : {}),
    }));
    assert.equal(review.status, 200);
    assert.ok(review.body.recognitionContext.startsWith(background), 'background prose may use independent wording');
    const terms = review.body.recognitionContext.split('\n').find(line => /^Key terms:/u.test(line));
    assert.match(terms, /\btone\b/u);
    assert.match(terms, /\benthusiasm\b/u);
    assert.doesNotMatch(terms, /interpersonal|social skills/u);
    reviewed.push(review.body);
  }
  assert.equal(structureCalls, 2, 'unsupported terms never trigger another model request');
  const created = await request('/api/chapters', json('POST', { ...reviewed[0], title: 'Grounded vocabulary' }));
  assert.equal(created.status, 201);
  assert.equal(briefCalls, 0);
  const id = created.body.chapter.id;
  const invalidSave = await request(`/api/chapters/${id}/brief`, json('PUT', { recognitionContext: rawContext }));
  assert.equal(invalidSave.status, 400);
  assert.equal(invalidSave.body.error.rule, 'keyword_not_in_source');
  assert.match(invalidSave.body.error.message, /transcript|source/iu);
  const beforeRegenerate = structureCalls;
  assert.equal((await request(`/api/chapters/${id}/brief/regenerate`, { method: 'POST' })).status, 202);
  await services.awaitIdle();
  const regenerated = await request(`/api/chapters/${id}`);
  assert.equal(regenerated.body.chapter.briefStatus, 'done');
  assert.equal(briefCalls, 1);
  assert.equal(structureCalls, beforeRegenerate);
  assert.doesNotMatch(regenerated.body.chapter.recognitionContext.split('\n').at(-1), /interpersonal|social skills/u);
  // Simulate an earlier saved note without going through the new manual guard.
  db.prepare('UPDATE chapters SET brief_summary=? WHERE id=?').run(rawContext, id);
  const uploaded = await request(`/api/chapters/${id}/recordings?kind=item&itemId=${created.body.items[0].id}&durationMs=1200`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: 'fake-grounding-audio',
  });
  assert.equal(uploaded.status, 201);
  await services.awaitIdle();
  assert.equal(transcribeCalls.length, 1);
  const sentSummary = transcribeCalls[0].brief.summary;
  assert.ok(sentSummary.startsWith(background));
  assert.doesNotMatch(sentSummary.split('\n').at(-1), /interpersonal|social skills/u);
  assert.equal(db.prepare('SELECT brief_summary FROM chapters WHERE id=?').get(id).brief_summary, rawContext, 'outbound filtering never rewrites old saved notes');
  for (const field of ['sourceText', 'pdfSourceText', 'script', 'tasks']) {
    assert.equal(Object.hasOwn(transcribeCalls[0], field), false);
  }
});

test('no-key local functions remain usable, sensitive files and cross-origin writes are blocked', async t => {
  let outgoing = 0;
  const { request, json, baseUrl, services } = await testServer(t, { autoTranscribe: true, fetch: async () => { outgoing++; throw new Error('must not call'); }, providers: { extractPdfLocally: async () => ({ extractionText: 'Offline text.', coverage: { pageCount: 1, processedPages: 1 } }) } });
  const health = await request('/api/health');
  assert.deepEqual(health.body, { ok: true, apiKeyConfigured: false });
  const blocked = await request('/api/chapters', json('POST', { title: 'Offline', inputMode: 'custom', sourceText: 'Read this.' }));
  assert.equal(blocked.status, 409, 'new chapters require a successful reviewed Send');
  const customSend = await request('/api/text/structure', json('POST', { inputMode: 'custom', sourceText: 'Read this.' }));
  assert.equal(customSend.status, 409);
  assert.equal(customSend.body.error.code, 'API_KEY_MISSING');
  // Seed an earlier chapter to verify existing offline recording and playback.
  const earlier = services.chapters.create({ title: 'Offline', script: 'Read this.' });
  const id = earlier.chapter.id;
  assert.equal(earlier.chapter.briefStatus, 'no_api_key');
  let result;
  result = await request(`/api/chapters/${id}/recordings?kind=chapter&durationMs=1500`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: 'stored offline audio',
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.recording.transcribeStatus, 'pending');
  assert.equal(result.body.recording.transcribeError, null);
  const audio = await fetch(baseUrl + result.body.recording.audioUrl);
  assert.equal(await audio.text(), 'stored offline audio');
  assert.equal((await request(`/api/chapters/${id}/brief/regenerate`, { method: 'POST' })).status, 409);
  assert.equal((await request(`/api/recordings/${result.body.recording.id}/retranscribe`, { method: 'POST' })).status, 409);
  const form = new FormData();
  form.append('file', new Blob(['PDF'], { type: 'application/pdf' }), 'x.pdf');
  const local = await request('/api/pdf/extract', { method: 'POST', body: form });
  assert.equal(local.status, 200);
  const missingKey = await request('/api/pdf/structure', json('POST', { importId: local.body.importId, extractionText: local.body.extractionText }));
  assert.equal(missingKey.body.error.code, 'API_KEY_MISSING');
  assert.match(missingKey.body.error.message, /Set OPENAI_API_KEY in \.env/);
  assert.doesNotMatch(missingKey.body.error.message, /\p{Script=Han}/u);
  assert.equal(outgoing, 0);
  for (const route of ['/.env', '/data/trainer.sqlite', '/src/config.js', '/src/server.js']) {
    const response = await fetch(baseUrl + route);
    assert.equal(response.status, 404);
  }
  const response = await fetch(baseUrl + '/api/chapters', {
    ...json('POST', { title: 'Attack', script: 'Injected' }),
    headers: { 'Content-Type': 'application/json', Origin: 'https://unrelated.example' },
  });
  assert.equal(response.status, 403);
  assert.equal(services.chapters.list().length, 1);
  const index = await fetch(baseUrl);
  assert.equal(index.status, 200);
  assert.ok((await index.text()).includes('Sing'));
});

test('HTTP validation rejects malformed requests without changing data', async t => {
  const { request, json } = await testServer(t, { autoTranscribe: true, key: 'fake-validation-key', providers: {
    structureText: async () => ({ tasks: [{ text: 'Test source.', speaker: '', timestamp: '' }], recognitionContext: 'Topic: language study.' }),
  } });
  const sourceText = 'Test source.';
  const review = await request('/api/text/structure', json('POST', { inputMode: 'custom', sourceText }));
  assert.equal(review.status, 200);
  const invalidRequests = [
    ['/api/chapters', json('POST', { ...review.body, inputMode: 'custom', title: '', sourceText }), 400],
    ['/api/text/structure', json('POST', { inputMode: 'custom', sourceText: '' }), 400],
    ['/api/chapters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }, 400],
    ['/api/chapters/abc', undefined, 404],
    ['/api/unknown', undefined, 404],
  ];
  for (const [route, options, status] of invalidRequests) {
    const result = await request(route, options);
    assert.equal(result.status, status);
    assert.match(result.body.error.message, /^[A-Z]/);
    assert.doesNotMatch(result.body.error.message, /\p{Script=Han}/u);
  }
  assert.equal((await request('/api/chapters')).body.chapters.length, 0);
  const form = new FormData();
  form.append('file', new Blob(['text'], { type: 'text/plain' }), 'script.txt');
  const result = await request('/api/pdf/extract', { method: 'POST', body: form });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.limit, 'extension');
  assert.match(result.body.error.message, /Only \.pdf files are supported/);
  assert.doesNotMatch(result.body.error.message, /\p{Script=Han}/u);
});

test('SSE delivers state changes and releases subscriptions on disconnect', async t => {
  const { baseUrl, services, app } = await testServer(t);
  const controller = new AbortController();
  const response = await fetch(baseUrl + '/api/events', { signal: controller.signal });
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  await reader.read();
  assert.equal(app.locals.events.listenerCount('chapter.changed'), 1);
  services.chapters.create({ title: 'Events', script: 'Hello.' });
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const { value } = await reader.read();
    assert.match(new TextDecoder().decode(value), /event: chapter\.changed/);
  } finally {
    clearTimeout(timer);
    controller.abort();
    await reader.cancel().catch(() => {});
  }
});
