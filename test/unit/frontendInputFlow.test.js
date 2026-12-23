import test from 'node:test';
import assert from 'node:assert/strict';

// Exercise the actual application event handlers with an in-memory form surface.
// Network responses are fixtures; this test never starts a server or uses an API key.
let harnessRun = 0;
async function formHarness({ detail, patchResult, routeHash, onRequest } = {}) {
  const globalNames = ['document', 'window', 'navigator', 'location', 'history', 'localStorage', 'Audio', 'EventSource', 'fetch', 'setTimeout', 'confirm'];
  const originals = new Map(globalNames.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const timers = [], calls = [], pending = [], confirmations = [], windowEvents = new Map();
  let savedDetail = detail && structuredClone(detail), confirmAnswer = true;
  const nativeTimeout = globalThis.setTimeout;
  const decode = value => String(value ?? '').replace(/&(?:amp|lt|gt|quot|#39);/gu, text => ({
    '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
  })[text]);
  const attributes = text => Object.fromEntries([...text.matchAll(/([\w-]+)(?:="([^"]*)")?/gu)].map(match => [match[1], decode(match[2] ?? '')]));
  const doc = { activeElement: null, querySelectorAll: () => [] };
  class Element {
    constructor(attrs = {}, value = '') {
      this.attrs = attrs;
      this.id = attrs.id;
      this.name = attrs.name;
      this.dataset = Object.fromEntries(Object.entries(attrs).filter(([key]) => key.startsWith('data-'))
        .map(([key, item]) => [key.slice(5).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase()), item]));
      this.value = decode(value || attrs.value || '');
      this.disabled = Object.hasOwn(attrs, 'disabled');
      this.checked = Object.hasOwn(attrs, 'checked');
      this.selectionStart = this.selectionEnd = this.scrollTop = this.scrollLeft = 0;
      this.selectionDirection = 'none';
      this.classList = { toggle() {} };
      this.events = new Map();
    }
    addEventListener(name, callback) { this.events.set(name, callback); }
    hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
    closest() { return this.dataset.action ? this : null; }
    focus() { doc.activeElement = this; }
    setSelectionRange(start, end, direction = 'none') {
      this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
    }
  }
  const app = new Element({ id: 'app' }), banners = new Element({ id: 'banners' });
  const notice = new Element({ id: 'notice' }), dock = new Element({ id: 'player-dock' });
  let markup = '', elements = [];
  Object.defineProperty(app, 'innerHTML', {
    get: () => markup,
    set(html) {
      markup = html;
      elements = [...html.matchAll(/<(input|textarea|button|form|span)\b([^>]*)>/gu)].map(match => {
        const value = match[1] === 'textarea' ? html.slice(match.index + match[0].length).split('</textarea>')[0] : '';
        return new Element(attributes(match[2]), value);
      });
    },
  });
  const find = selector => {
    if (selector.startsWith('#')) return elements.find(node => node.id === selector.slice(1));
    const constraints = [...selector.matchAll(/\[([\w-]+)="([^"]*)"\]/gu)];
    return elements.find(node => constraints.length && constraints.every(([, key, value]) => node.attrs[key] === value));
  };
  app.querySelector = find;
  app.querySelectorAll = () => [];
  app.contains = node => elements.includes(node);
  doc.querySelector = selector => ({ '#app': app, '#banners': banners, '#notice': notice, '#player-dock': dock })[selector] ?? find(selector);
  doc.getElementById = id => find(`#${id}`);
  const fixture = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  const values = {
    document: doc,
    window: { MediaRecorder: class {}, addEventListener(name, callback) { windowEvents.set(name, callback); } },
    navigator: { mediaDevices: { getUserMedia() {} } },
    location: { hash: routeHash ?? (detail ? `#/chapters/${detail.chapter.id}` : '#/new') },
    history: { replaceState() {} },
    localStorage: { getItem() { return null; }, setItem() {} },
    Audio: class { addEventListener() {} pause() {} },
    EventSource: class { addEventListener() {} close() {} },
    confirm: message => { confirmations.push(message); return confirmAnswer; },
    setTimeout: (...args) => { const timer = nativeTimeout(...args); timers.push(timer); return timer; },
    fetch: (url, options = {}) => {
      calls.push({ url, options });
      const handled = onRequest?.(url, options, {
        fixture, getDetail: () => structuredClone(savedDetail),
        setDetail: value => { savedDetail = structuredClone(value); },
      });
      if (handled !== undefined) return handled;
      if (url === '/api/health') return Promise.resolve(fixture({ apiKeyConfigured: true }));
      if (url === '/api/text/structure' || url === '/api/pdf/extract') {
        return new Promise(resolve => pending.push({ url, options, resolve: body => resolve(fixture(body)) }));
      }
      if (url === '/api/chapters' && options.method === 'POST') return Promise.resolve(fixture({ chapter: { id: 77 } }));
      if (savedDetail && url === `/api/chapters/${savedDetail.chapter.id}`) {
        if (options.method === 'PATCH') {
          const payload = JSON.parse(options.body);
          savedDetail = structuredClone(patchResult ?? savedDetail);
          if (Object.hasOwn(payload, 'autoTranscribe')) savedDetail.chapter.autoTranscribe = payload.autoTranscribe;
        }
        return Promise.resolve(fixture(savedDetail));
      }
      throw new Error(`Unexpected fixture request: ${url}`);
    },
  };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  try {
    await import(`../../public/app.js?input-flow=${Date.now()}-${++harnessRun}`);
    await flush();
  } catch (error) {
    for (const timer of timers) clearTimeout(timer);
    for (const [name, descriptor] of originals) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name];
    throw error;
  }
  return {
    app, doc, banners, calls, pending, confirmations, flush,
    setConfirmAnswer(answer) { confirmAnswer = answer; },
    field(id) { const field = find(`#${id}`); assert.ok(field, `Expected field ${id}`); return field; },
    click(action, mode) {
      const button = find(`[data-action="${action}"]${mode ? `[data-mode="${mode}"]` : ''}`);
      assert.ok(button, `Expected action ${action}`);
      return app.events.get('click')({ target: button });
    },
    clickTask(action, index) {
      const button = find(`[data-action="${action}"][data-task-scope="edit"][data-task-index="${index}"]`);
      assert.ok(button, `Expected edit task ${index} action ${action}`);
      return app.events.get('click')({ target: button });
    },
    change(id, checked) {
      const node = this.field(id); node.checked = checked;
      return app.events.get('change')({ target: node });
    },
    async go(hash) {
      globalThis.location.hash = hash; windowEvents.get('hashchange')(); await flush();
    },
    input(id, value, position) {
      const node = this.field(id);
      node.value = value;
      if (position) Object.assign(node, position);
      node.focus();
      app.events.get('input')({ target: node });
    },
    upload(file) {
      const node = this.field('pdf-input');
      node.files = [file];
      return app.events.get('change')({ target: node });
    },
    submit(formId = 'new-chapter-form') { return app.events.get('submit')({ target: this.field(formId), preventDefault() {} }); },
    async returnToForm() {
      globalThis.location.hash = '#/new';
      windowEvents.get('hashchange')();
      await flush();
    },
    close() {
      for (const timer of timers) clearTimeout(timer);
      for (const [name, descriptor] of originals) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name];
    },
  };
}

test('the unified form only generates on Send and preserves reviewed edits, caret, and the other mode draft', async () => {
  const ui = await formHarness();
  const generated = (sourceText, importId, inputMode = 'custom') => ({
    inputMode, sourceText, importId, recognitionContext: 'An informal conversation about practicing English.',
    tasks: [{ text: 'One paragraph. Several sentences stay together.', speaker: 'Host', timestamp: '00:18' },
      { text: 'A second paragraph.', speaker: 'Guest', timestamp: '00:42' }],
  });
  const submitDisabled = () => /type="submit" disabled/u.test(ui.app.innerHTML);
  try {
    await ui.click('input-mode', 'custom');
    ui.input('new-title', 'My title');
    ui.input('custom-source-text', 'An unsent paragraph.');
    await ui.click('sample');
    assert.equal(ui.calls.filter(call => call.url === '/api/text/structure').length, 0, 'typing and sample text must not call the model');
    assert.equal(submitDisabled(), true);
    const original = '  [00:18] Host: One paragraph. Several sentences stay together.\n\n[00:42] Guest: A second paragraph.  ';
    ui.input('custom-source-text', original);
    const staleSend = ui.click('custom-send');
    const stale = ui.pending.shift();
    assert.deepEqual(JSON.parse(stale.options.body), { inputMode: 'custom', sourceText: original });
    const corrected = `${original}\nA source correction.`;
    ui.input('custom-source-text', corrected);
    assert.equal(stale.options.signal.aborted, true, 'editing the source must cancel an in-flight Send');
    stale.resolve(generated(original, 'stale-proof'));
    await staleSend;
    assert.equal(ui.field('custom-source-text').value, corrected);
    assert.equal(submitDisabled(), true);
    assert.doesNotMatch(ui.app.innerHTML, /Review paragraph tasks/u);

    const successfulSend = ui.click('custom-send'), current = ui.pending.shift();
    current.resolve(generated(corrected, 'review-proof'));
    await successfulSend;
    assert.equal(submitDisabled(), false);
    ui.input('custom-text-1', 'A corrected task paragraph.');
    await ui.click('custom-context-edit');
    assert.match(ui.app.innerHTML, /data-action="custom-send" disabled/u);
    ui.input('custom-recognition-context', 'word '.repeat(301));
    await ui.click('custom-context-save');
    assert.match(ui.app.innerHTML, /300 words/u);
    assert.equal(submitDisabled(), true);
    ui.input('custom-recognition-context', 'Topic: conversational English.\nKey terms: paragraph; sentences.');
    await ui.click('custom-context-save');
    assert.equal(submitDisabled(), false);
    const position = { selectionStart: 11, selectionEnd: 14, selectionDirection: 'backward', scrollTop: 92, scrollLeft: 4 };
    ui.input('custom-source-text', `${corrected}\nAnother edit.`, position);
    assert.equal(submitDisabled(), true);
    assert.equal(ui.doc.activeElement, ui.field('custom-source-text'));
    for (const [key, value] of Object.entries(position)) assert.equal(ui.field('custom-source-text')[key], value, `Preserve ${key} after a status transition`);
    ui.input('custom-source-text', corrected, position);
    assert.equal(submitDisabled(), false, 'exact undo must rerender the enabled Create control');
    assert.equal(ui.field('custom-text-1').value, 'A corrected task paragraph.');

    await ui.click('input-mode', 'pdf');
    const extraction = ui.upload(new File(['%PDF-fixture'], 'episode.pdf', { type: 'application/pdf' }));
    const upload = ui.pending.shift();
    ui.input('new-title', 'My PDF title during extraction');
    upload.resolve({ title: 'episode.pdf', importId: 'local-source', extractionText: 'Host 00:00\nPDF source.', coverage: { pageCount: 1, processedPages: 1 } });
    await extraction;
    assert.equal(ui.field('new-title').value, 'My PDF title during extraction');
    assert.equal(ui.field('pdf-extraction-text').value, 'Host 00:00\nPDF source.');
    assert.equal(ui.calls.filter(call => call.url === '/api/text/structure').length, 2, 'PDF upload is local extraction only');
    await ui.click('input-mode', 'custom');
    assert.equal(ui.field('new-title').value, 'My title');
    assert.equal(ui.field('custom-text-1').value, 'A corrected task paragraph.');
    assert.equal(submitDisabled(), false);
    await ui.submit();
    const create = ui.calls.find(call => call.url === '/api/chapters' && call.options.method === 'POST');
    assert.ok(create);
    assert.deepEqual(JSON.parse(create.options.body), {
      inputMode: 'custom', title: 'My title', sourceText: corrected, importId: 'review-proof',
      tasks: [{ text: 'One paragraph. Several sentences stay together.', speaker: 'Host', timestamp: '00:18' },
        { text: 'A corrected task paragraph.', speaker: 'Guest', timestamp: '00:42' }],
      recognitionContext: 'Topic: conversational English.\nKey terms: paragraph; sentences.',
    });
    assert.equal(ui.calls.filter(call => call.url === '/api/text/structure').length, 2, 'Create must not generate again');
    await ui.returnToForm();
    await ui.click('input-mode', 'pdf');
    assert.equal(ui.field('new-title').value, 'My PDF title during extraction', 'creating Custom must preserve the PDF draft');
    assert.equal(ui.field('pdf-extraction-text').value, 'Host 00:00\nPDF source.');
  } finally { ui.close(); }
});

function savedChapterDetail({ inputMode = 'custom', practiced = false } = {}) {
  return {
    apiKeyConfigured: true,
    chapter: {
      id: 12, inputMode, title: 'Saved dialogue', script: 'A saved script is not the task editor source.',
      scriptVersion: 1, createdAt: '2026-12-13T01:00:00Z', briefStatus: 'done',
      briefSummary: 'Topic: everyday conversation.', briefKeywords: [],
      ...(inputMode === 'pdf' ? { pdfSourceText: 'An original PDF transcript.' } : {}),
    },
    items: [
      { id: 31, seq: 1, displayText: 'First saved paragraph. Both sentences stay together.',
        compareText: 'First saved paragraph. Both sentences stay together.', speaker: 'Host', timestamp: '07:45',
        recording: null, passed: false, practiced, comparedAt: practiced ? '2026-12-13T02:00:00Z' : null,
        score: 0, unmatchedWords: [], recognizedWords: [] },
      { id: 32, seq: 2, displayText: 'A second saved turn.', compareText: 'A second saved turn.',
        speaker: 'Unknown Speaker', timestamp: '07:45', recording: null, passed: false, score: 0,
        unmatchedWords: [], recognizedWords: [] },
    ],
    chapterRecording: null, batchRecording: null, comparison: null, practiceLog: [],
  };
}
const patchCalls = ui => ui.calls.filter(call => call.options.method === 'PATCH');
const structureCalls = ui => ui.calls.filter(call => /\/(?:text|pdf)\/(?:structure|extract)/u.test(call.url));

test('Custom chapter Edit uses saved tasks and submits text, labels, additions and removals as tasks', async () => {
  const detail = savedChapterDetail();
  const editedTasks = [
    { text: 'An edited paragraph. Its two sentences remain one task.', speaker: 'Edited Host', timestamp: '07:46' },
    { text: 'An added paragraph. It also has two sentences.', speaker: 'Unknown Speaker', timestamp: '07:46' },
  ];
  const patchResult = structuredClone(detail);
  patchResult.items = editedTasks.map((task, index) => ({
    ...detail.items[index], id: 41 + index, displayText: task.text, compareText: task.text,
    speaker: task.speaker, timestamp: task.timestamp,
  }));
  const ui = await formHarness({ detail, patchResult });
  try {
    await ui.click('edit');
    assert.equal(ui.field('edit-title').value, 'Saved dialogue');
    assert.equal(ui.field('edit-text-0').value, detail.items[0].displayText, 'saved tasks, not the derived full script, populate the editor');
    assert.equal(ui.field('edit-text-1').value, detail.items[1].displayText);
    assert.equal(ui.field('edit-speaker-1').value, 'Unknown Speaker');
    assert.equal(ui.field('edit-timestamp-0').value, ui.field('edit-timestamp-1').value);
    assert.doesNotMatch(ui.app.innerHTML, /id="edit-script"|id="edit-pdf-source"/u);
    ui.input('edit-text-0', editedTasks[0].text);
    ui.input('edit-speaker-0', editedTasks[0].speaker);
    ui.input('edit-timestamp-0', editedTasks[0].timestamp);
    await ui.clickTask('task-add', 0);
    assert.equal(ui.field('edit-text-1').value, '');
    assert.equal(ui.field('edit-text-2').value, detail.items[1].displayText);
    ui.input('edit-text-1', editedTasks[1].text);
    ui.input('edit-speaker-1', editedTasks[1].speaker);
    ui.input('edit-timestamp-1', editedTasks[1].timestamp);
    await ui.clickTask('task-remove', 2);
    assert.doesNotMatch(ui.app.innerHTML, /id="edit-text-2"/u);
    await ui.submit('edit-chapter-form');
    assert.equal(patchCalls(ui).length, 1);
    assert.deepEqual(JSON.parse(patchCalls(ui)[0].options.body), { title: 'Saved dialogue', tasks: editedTasks });
    assert.equal(structureCalls(ui).length, 0, 'editing saved tasks never requests another Send or PDF extraction');
    assert.equal(ui.confirmations.length, 0, 'a chapter without practice needs no reset confirmation');
    assert.doesNotMatch(ui.app.innerHTML, /id="edit-chapter-form"/u);
    await ui.click('edit');
    for (const [index, task] of editedTasks.entries()) {
      assert.equal(ui.field(`edit-text-${index}`).value, task.text);
      assert.equal(ui.field(`edit-speaker-${index}`).value, task.speaker);
      assert.equal(ui.field(`edit-timestamp-${index}`).value, task.timestamp);
    }
  } finally { ui.close(); }
});

test('PDF and Custom no-op or title-only Edit sends only the title without practice-reset confirmation', async () => {
  for (const inputMode of ['pdf', 'custom']) {
    const detail = savedChapterDetail({ inputMode, practiced: true });
    const ui = await formHarness({ detail });
    try {
      await ui.click('edit');
      ui.input('edit-speaker-0', detail.items[0].speaker);
      ui.input('edit-timestamp-1', detail.items[1].timestamp);
      await ui.submit('edit-chapter-form');
      assert.deepEqual(JSON.parse(patchCalls(ui)[0].options.body), { title: 'Saved dialogue' }, `${inputMode} no-op omits content`);
      await ui.click('edit');
      ui.input('edit-title', 'A new title');
      await ui.submit('edit-chapter-form');
      assert.deepEqual(JSON.parse(patchCalls(ui)[1].options.body), { title: 'A new title' }, `${inputMode} renaming omits content`);
      assert.equal(ui.confirmations.length, 0, `${inputMode} unchanged tasks do not ask to reset practice`);
      assert.equal(structureCalls(ui).length, 0);
    } finally { ui.close(); }
  }
});

test('changing Custom task metadata respects the existing practice-reset confirmation and cancellation', async () => {
  const detail = savedChapterDetail({ practiced: true });
  const ui = await formHarness({ detail });
  try {
    await ui.click('edit');
    ui.input('edit-speaker-0', 'Guest');
    ui.setConfirmAnswer(false);
    await ui.submit('edit-chapter-form');
    assert.equal(patchCalls(ui).length, 0, 'declining reset must not save or rebuild tasks');
    assert.equal(ui.field('edit-speaker-0').value, 'Guest', 'the unsaved edit remains available');
    assert.equal(ui.confirmations.length, 1);
    assert.match(ui.confirmations[0], /reset task results.*remove task recordings/u);
    ui.setConfirmAnswer(true);
    await ui.submit('edit-chapter-form');
    const payload = JSON.parse(patchCalls(ui)[0].options.body);
    assert.equal(payload.tasks[0].speaker, 'Guest');
    assert.equal(payload.tasks[0].text, detail.items[0].displayText);
    assert.equal('script' in payload, false);
    assert.equal(ui.confirmations.length, 2);
    assert.equal(structureCalls(ui).length, 0);
  } finally { ui.close(); }
});

test('invalid Custom task edits stay in the form and cannot issue a PATCH or reset confirmation', async () => {
  const ui = await formHarness({ detail: savedChapterDetail({ practiced: true }) });
  try {
    await ui.click('edit');
    ui.input('edit-text-0', '   ');
    await ui.submit('edit-chapter-form');
    assert.equal(patchCalls(ui).length, 0);
    assert.equal(ui.confirmations.length, 0);
    assert.match(ui.app.innerHTML, /Each task must contain spoken text/u);
    assert.equal(ui.field('edit-text-0').value, '   ');
    assert.equal(structureCalls(ui).length, 0);
  } finally { ui.close(); }
});

test('cancelling Custom chapter Edit discards draft tasks and reopening restores the saved list', async () => {
  const detail = savedChapterDetail();
  const ui = await formHarness({ detail });
  try {
    await ui.click('edit');
    ui.input('edit-title', 'An unsaved title');
    ui.input('edit-text-0', 'Unsaved wording.');
    ui.input('edit-speaker-1', 'Invented Host');
    ui.input('edit-timestamp-1', '09:59');
    await ui.clickTask('task-add', 1);
    ui.input('edit-text-2', 'An unsaved extra paragraph.');
    await ui.click('edit-cancel');
    assert.doesNotMatch(ui.app.innerHTML, /id="edit-chapter-form"/u);
    await ui.click('edit');
    assert.equal(ui.field('edit-title').value, detail.chapter.title);
    for (const [index, task] of detail.items.entries()) {
      assert.equal(ui.field(`edit-text-${index}`).value, task.displayText);
      assert.equal(ui.field(`edit-speaker-${index}`).value, task.speaker);
      assert.equal(ui.field(`edit-timestamp-${index}`).value, task.timestamp);
    }
    assert.doesNotMatch(ui.app.innerHTML, /id="edit-text-2"/u);
    assert.equal(patchCalls(ui).length, 0);
    assert.equal(ui.confirmations.length, 0);
    assert.equal(structureCalls(ui).length, 0);
  } finally { ui.close(); }
});

test('the recording preference defaults off and stays synchronized across chapter, task and continuous pages', async () => {
  const detail = savedChapterDetail();
  const ui = await formHarness({ detail });
  try {
    assert.equal(ui.field('auto-transcribe').checked, false);
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
    await ui.change('auto-transcribe', true);
    assert.deepEqual(JSON.parse(patchCalls(ui)[0].options.body), { autoTranscribe: true });
    assert.equal(ui.field('auto-transcribe').checked, true);
    await ui.go('#/chapters/12/items/31');
    assert.equal(ui.field('auto-transcribe').checked, true);
    await ui.change('auto-transcribe', false);
    assert.deepEqual(JSON.parse(patchCalls(ui)[1].options.body), { autoTranscribe: false });
    await ui.go('#/chapters/12/continuous?items=31,32');
    assert.equal(ui.field('auto-transcribe').checked, false);
    assert.match(ui.app.innerHTML, /Choose Send for transcription when you are ready/u);
    await ui.go('#/chapters/12');
    assert.equal(ui.field('auto-transcribe').checked, false);
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0, 'setting changes never submit recordings or regenerate content');
    assert.equal(ui.confirmations.length, 0, 'a recording preference does not reset practice');
  } finally { ui.close(); }
});

test('recording waits for the persisted preference and an old response cannot overwrite another route', async () => {
  let finishPreference;
  const detail = savedChapterDetail();
  const ui = await formHarness({
    detail, routeHash: '#/chapters/12/items/31',
    onRequest(url, options, api) {
      if (url === '/api/chapters/12' && options.method === 'PATCH') return new Promise(resolve => {
        finishPreference = () => {
          const saved = api.getDetail(); saved.chapter.autoTranscribe = true; api.setDetail(saved);
          resolve(api.fixture(saved));
        };
      });
    },
  });
  try {
    const saving = ui.change('auto-transcribe', true);
    assert.equal(ui.field('auto-transcribe').disabled, true);
    assert.equal(ui.field('auto-transcribe').checked, true);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    await ui.click('record');
    await ui.change('auto-transcribe', false);
    assert.equal(patchCalls(ui).length, 1);
    await ui.go('#/new');
    finishPreference();
    await saving;
    assert.match(ui.app.innerHTML, /id="new-chapter-form"/u);
    assert.doesNotMatch(ui.app.innerHTML, /id="auto-transcribe"/u);
    await ui.go('#/chapters/12/items/31');
    assert.equal(ui.field('auto-transcribe').checked, true);
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
  } finally { ui.close(); }
});

test('a failed preference acknowledgement refreshes the actual saved setting rather than assuming it was rejected', async () => {
  const detail = savedChapterDetail();
  const ui = await formHarness({
    detail,
    onRequest(url, options, api) {
      if (url === '/api/chapters/12' && options.method === 'PATCH') {
        const saved = api.getDetail(); saved.chapter.autoTranscribe = true; api.setDetail(saved);
        return Promise.reject(new TypeError('The server committed but its response was lost.'));
      }
    },
  });
  try {
    await ui.change('auto-transcribe', true);
    assert.equal(ui.field('auto-transcribe').checked, true, 'GET reconciles the stored preference after an uncertain acknowledgement');
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.match(ui.app.innerHTML, /Could not confirm the recording preference/u);
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
    assert.equal(patchCalls(ui).length, 1, 'no automatic preference retry');
  } finally { ui.close(); }
});

test('a locally saved take is sent only on request and duplicate clicks cannot start another transcription', async () => {
  let acknowledge;
  const detail = savedChapterDetail();
  detail.items[0].recording = {
    id: 71, kind: 'item', durationMs: 2500, sizeBytes: 400, transcript: null,
    transcribeStatus: 'pending', compareStatus: 'none', audioUrl: '/api/recordings/71/audio',
  };
  const ui = await formHarness({
    detail, routeHash: '#/chapters/12/items/31',
    onRequest(url, options, api) {
      if (url === '/api/recordings/71/retranscribe') return new Promise(resolve => {
        acknowledge = () => {
          const saved = api.getDetail();
          Object.assign(saved.items[0].recording, { transcribeStatus: 'done', transcript: 'The recognized recording.', compareStatus: 'compared' });
          api.setDetail(saved);
          resolve(new Response(JSON.stringify({ transcribeStatus: 'transcribing' }), { status: 202 }));
        };
      });
    },
  });
  try {
    assert.match(ui.app.innerHTML, /Saved locally/u);
    assert.match(ui.app.innerHTML, /Not sent for transcription\. This take has not been evaluated/u);
    assert.match(ui.app.innerHTML, />Send for transcription<\/button>/u);
    const sends = () => ui.calls.filter(call => call.url === '/api/recordings/71/retranscribe');
    assert.equal(sends().length, 0);
    const sending = ui.click('retranscribe');
    assert.equal(sends().length, 1);
    assert.match(ui.app.innerHTML, /Sending for transcription/u);
    assert.match(ui.app.innerHTML, /data-action="retranscribe"[^>]*disabled/u);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    assert.equal(ui.field('auto-transcribe').disabled, true);
    await ui.click('retranscribe');
    await ui.change('auto-transcribe', true);
    assert.equal(sends().length, 1);
    assert.equal(patchCalls(ui).length, 0);
    acknowledge();
    await sending;
    assert.match(ui.app.innerHTML, />Transcribe again<\/button>/u);
    assert.doesNotMatch(ui.app.innerHTML, /This take has not been evaluated/u);
    assert.equal(ui.field('auto-transcribe').checked, false);
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.equal(sends().length, 1);
  } finally { ui.close(); }
});

test('an accepted manual send stays busy when its follow-up refresh cannot reach the server', async () => {
  const detail = savedChapterDetail();
  detail.items[0].recording = {
    id: 71, kind: 'item', durationMs: 2500, sizeBytes: 400, transcript: null,
    transcribeStatus: 'pending', compareStatus: 'none', audioUrl: '/api/recordings/71/audio',
  };
  let accepted = false;
  const ui = await formHarness({
    detail, routeHash: '#/chapters/12/items/31',
    onRequest(url, options) {
      if (url === '/api/recordings/71/retranscribe') {
        accepted = true;
        return Promise.resolve(new Response(JSON.stringify({ transcribeStatus: 'transcribing' }), { status: 202 }));
      }
      if (url === '/api/chapters/12' && !options.method && accepted) return Promise.reject(new TypeError('GET temporarily failed.'));
    },
  });
  try {
    await ui.click('retranscribe');
    assert.match(ui.app.innerHTML, /Transcribing\. Your recording is saved/u);
    assert.match(ui.app.innerHTML, /data-action="retranscribe"[^>]*disabled/u);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    assert.equal(ui.field('auto-transcribe').disabled, true);
    await ui.click('retranscribe');
    assert.equal(ui.calls.filter(call => call.url === '/api/recordings/71/retranscribe').length, 1);
  } finally { ui.close(); }
});

test('an uncertain preference blocks new recording until the saved chapter setting is confirmed', async () => {
  const detail = savedChapterDetail();
  let failReads = false;
  const ui = await formHarness({
    detail, routeHash: '#/chapters/12/items/31',
    onRequest(url, options, api) {
      if (url === '/api/chapters/12' && options.method === 'PATCH') {
        const saved = api.getDetail(); saved.chapter.autoTranscribe = true; api.setDetail(saved);
        failReads = true;
        return Promise.reject(new TypeError('Preference changed, but its acknowledgement was lost.'));
      }
      if (url === '/api/chapters/12' && !options.method && failReads) return Promise.reject(new TypeError('The confirmation GET also failed.'));
    },
  });
  try {
    await ui.change('auto-transcribe', true);
    assert.match(ui.app.innerHTML, /The recording preference could not be confirmed\. Refresh before recording/u);
    assert.match(ui.app.innerHTML, />Refresh preference<\/button>/u);
    assert.equal(ui.field('auto-transcribe').disabled, true);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    await ui.click('record');
    await ui.change('auto-transcribe', false);
    assert.equal(patchCalls(ui).length, 1, 'an unknown preference cannot be changed or treated as safely off');
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
    failReads = false;
    await ui.click('refresh');
    assert.equal(ui.field('auto-transcribe').checked, true, 'the committed server value is displayed after reconciliation');
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.doesNotMatch(ui.app.innerHTML, /data-action="record" disabled/u);
    assert.doesNotMatch(ui.app.innerHTML, /The recording preference could not be confirmed|Could not confirm the recording preference/u);
    assert.equal(patchCalls(ui).length, 1);
  } finally { ui.close(); }
});

test('an uncertain chapter preference does not block another confirmed chapter', async () => {
  const detail = savedChapterDetail();
  let failOriginalReads = false;
  const other = savedChapterDetail();
  other.chapter.id = 13; other.chapter.autoTranscribe = false;
  const ui = await formHarness({
    detail, routeHash: '#/chapters/12/items/31',
    onRequest(url, options, api) {
      if (url === '/api/chapters/12' && options.method === 'PATCH') {
        failOriginalReads = true;
        return Promise.reject(new TypeError('Preference acknowledgement lost.'));
      }
      if (url === '/api/chapters/12' && !options.method && failOriginalReads) return Promise.reject(new TypeError('Original chapter still unavailable.'));
      if (url === '/api/chapters/13' && !options.method) return Promise.resolve(api.fixture(other));
    },
  });
  try {
    await ui.change('auto-transcribe', true);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    await ui.go('#/chapters/13/items/31');
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.equal(ui.field('auto-transcribe').checked, false);
    assert.doesNotMatch(ui.app.innerHTML, /data-action="record" disabled/u);
    await ui.go('#/chapters/12/items/31');
    assert.match(ui.app.innerHTML, /Unable to open this page/u);
    assert.doesNotMatch(ui.app.innerHTML, /data-action="record"/u, 'returning cannot expose a stale off preference');
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
  } finally { ui.close(); }
});

test('a preference acknowledgement from an older chapter route requires a confirmed refresh before recording', async () => {
  const detail = savedChapterDetail();
  let finishPreference, failReads = false;
  const ui = await formHarness({
    detail,
    onRequest(url, options, api) {
      if (url === '/api/chapters/12' && options.method === 'PATCH') return new Promise(resolve => {
        finishPreference = () => {
          const saved = api.getDetail(); saved.chapter.autoTranscribe = true; api.setDetail(saved);
          failReads = true;
          resolve(api.fixture(saved));
        };
      });
      if (url === '/api/chapters/12' && !options.method && failReads) return Promise.reject(new TypeError('The route confirmation GET failed.'));
    },
  });
  try {
    const saving = ui.change('auto-transcribe', true);
    await ui.go('#/chapters/12/items/31');
    finishPreference();
    await saving;
    assert.match(ui.app.innerHTML, /The recording preference could not be confirmed\. Refresh before recording/u);
    assert.equal(ui.field('auto-transcribe').disabled, true);
    assert.match(ui.app.innerHTML, /data-action="record" disabled/u);
    await ui.click('record');
    assert.equal(ui.calls.filter(call => call.options.method === 'POST').length, 0);
    failReads = false;
    await ui.click('refresh');
    assert.equal(ui.field('auto-transcribe').checked, true);
    assert.equal(ui.field('auto-transcribe').disabled, false);
    assert.doesNotMatch(ui.app.innerHTML, /data-action="record" disabled/u);
    assert.equal(patchCalls(ui).length, 1);
  } finally { ui.close(); }
});
