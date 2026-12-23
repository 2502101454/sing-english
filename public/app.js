import { request, jsonRequest, uploadRecording, uploadPdf, structureText, subscribeEvents, ServerUnreachableError } from './api.js';
import { createRecorder } from './recorder.js';
import { createPlayer } from './player.js';
import { escapeHtml as e, formatDuration, parseRoute, validatePdfFile, validateChapter, providerMessage } from './lib/utils.js';
import { countWords, recognitionContext, validateBrief } from './lib/briefRules.js';
import { recordBlocked, transcriptionPreferenceBlocked, manualTranscriptionBlocked } from './views/shared.js';
import { blankInputs, chapterPayload, canAcceptInputResult, canAcceptPdfResult, inputSourceText, setInputSource, validateTasks, tasksToScript, taskLabel, taskPracticed } from './lib/tasks.js';
import { orderedSelection, recordingRouteMatches, captureRecordingTarget, reconcileSelection } from './lib/continuous.js';
import * as homeView from './views/home.js';
import * as newView from './views/newChapter.js';
import * as chapterView from './views/chapter.js';
import * as retryView from './views/retry.js';
import * as continuousView from './views/continuous.js';
import * as settingsView from './views/settings.js';

const root = document.querySelector('#app');
const bannerRoot = document.querySelector('#banners');
const noticeRoot = document.querySelector('#notice');
const dock = document.querySelector('#player-dock');
const state = {
  route: parseRoute(location.hash), routeHash: location.hash || '#/', routeVersion: 0,
  chapters: [], detail: null, settings: null, loading: true,
  capabilities: Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder),
  recording: false, uploading: false, elapsedMs: 0, serverUnreachable: false,
  apiKeyConfigured: null, filter: 'all', editChapter: false, editBrief: false,
  inputMode: 'pdf', inputDrafts: blankInputs(), inputVersion: 0, pdfStatus: 'idle', customStatus: 'idle', pendingUpload: null,
  unplayableIds: new Set(),
  selectedTaskIds: [],
  sendingRecordingIds: new Set(), savingTranscriptionPreference: false,
  unconfirmedTranscriptionPreferences: new Set(),
};
let recorder, noticeTimer, refreshTimer, recordingTarget, activeInputAbortController, newestRequest = 0, preferenceRequest = 0;
const activeInput = () => state.inputDrafts[state.inputMode];
const editableTask = (item) => ({ text: item.text ?? item.displayText, speaker: item.speaker ?? '', timestamp: item.timestamp ?? '' });
function cancelInputRequest() {
  activeInputAbortController?.abort();
  activeInputAbortController = null;
}
function restoreInputStatuses() {
  for (const mode of ['pdf', 'custom']) state[`${mode}Status`] = newView.inputDraftStatus(mode, state.inputDrafts[mode]);
}
function resumeTask(chapterId, itemId) {
  try {
    if (itemId) localStorage.setItem(`sing-english-task-${chapterId}`, String(itemId));
    return Number(localStorage.getItem(`sing-english-task-${chapterId}`)) || null;
  } catch { return itemId ?? null; }
}
function acceptDetail(result, { confirmTranscriptionPreference = false } = {}) {
  if (confirmTranscriptionPreference && typeof result.chapter.autoTranscribe === 'boolean') {
    if (state.unconfirmedTranscriptionPreferences.delete(result.chapter.id) && !state.savingTranscriptionPreference) {
      state.transcriptionPreferenceError = null;
    }
  }
  state.selectedTaskIds = reconcileSelection(state.selectedTaskIds, state.detail?.chapter, result);
  state.detail = result;
  if (state.route.name === 'continuous') {
    const selection = orderedSelection(result.items, state.route.itemIds);
    if (selection.ok) state.selectedTaskIds = selection.itemIds;
  }
}
const player = createPlayer({
  onChange(info) {
    dock.hidden = !info;
    if (info) dock.innerHTML = `<span class="player-title">${e(info.label)}</span><span class="player-progress">${formatDuration(info.elapsedMs)} / ${formatDuration(info.durationMs)}</span><button type="button" data-player="${info.playing ? 'pause' : 'resume'}" ${state.recording ? 'disabled' : ''}>${info.playing ? 'Pause' : 'Resume'}</button><button type="button" data-player="stop">Stop</button>`;
  },
  onError(id, message) { state.unplayableIds.add(id); toast(message, true); render(); },
});
function toast(message, error = false) {
  clearTimeout(noticeTimer); noticeRoot.textContent = message; noticeRoot.className = error ? 'error' : ''; noticeRoot.hidden = false;
  noticeTimer = setTimeout(() => { noticeRoot.hidden = true; }, error ? 10000 : 5500);
}
function showError(error) {
  if (error instanceof ServerUnreachableError) { state.serverUnreachable = true; renderBanners(); }
  return providerMessage(error);
}
function renderBanners() {
  bannerRoot.innerHTML = `${!state.capabilities ? '<div class="banner">This browser does not support microphone recording. Use the latest or previous stable version of Chrome, Edge, Safari, or Firefox. Chapters, playback, and practice logs are still available.</div>' : ''}
    ${state.serverUnreachable ? '<div class="banner error" role="alert">Cannot connect to the local server. Run <code>bash sing-english-finch.sh start</code> in the project folder, then refresh this page once the server is running.</div>' : ''}
    ${state.apiKeyConfigured === false ? '<div class="banner">No API key configured. Local PDF extraction, writing text, recording, and playback are available. Send in both input modes, automatic recognition context, and transcription need <code>OPENAI_API_KEY</code> in <code>.env</code> and a server restart. Review and Send before creating a chapter. <a class="text-link" href="#/settings">View settings</a></div>' : ''}`;
}
function render() {
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  const focusState = focused?.id ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd } : null;
  const openDetails = [...root.querySelectorAll('details[open]')].map((node) => [...root.querySelectorAll('details')].indexOf(node));
  renderBanners();
  document.querySelectorAll('[data-nav]').forEach((node) => node.classList.toggle('active', node.dataset.nav === state.route.name));
  if (state.loading) root.innerHTML = '<div class="loading"><span class="spinner"></span>Opening your practice notebook…</div>';
  else if (state.pageError) root.innerHTML = `<section class="form-page"><h1>Unable to open this page.</h1><p class="muted">${e(state.pageError)}</p><button type="button" data-action="refresh">Try again</button> <a href="#/" class="button secondary">Back to my chapters</a></section>`;
  else if (state.route.name === 'home') root.innerHTML = homeView.render(state);
  else if (state.route.name === 'new') root.innerHTML = newView.render(state);
  else if (state.route.name === 'chapter') root.innerHTML = chapterView.render(state);
  else if (state.route.name === 'retry') root.innerHTML = retryView.render(state);
  else if (state.route.name === 'continuous') root.innerHTML = continuousView.render(state);
  else if (state.route.name === 'settings') root.innerHTML = settingsView.render(state);
  else root.innerHTML = '<div class="empty"><h1>Page not found.</h1><a class="button" href="#/">Back to my chapters</a></div>';
  if (focusState) {
    const node = document.getElementById(focusState.id);
    if (node) { node.focus({ preventScroll: true }); if (typeof node.setSelectionRange === 'function' && focusState.start !== null) node.setSelectionRange(focusState.start, focusState.end); }
  }
  for (const index of openDetails) { const node = root.querySelectorAll('details')[index]; if (node) node.open = true; }
}
async function refresh({ showLoading = false } = {}) {
  const requestId = ++newestRequest;
  const routeVersion = state.routeVersion;
  if (showLoading) { state.loading = true; render(); }
  try {
    let result;
    if (state.route.name === 'home') result = await request('/api/chapters');
    else if (['chapter', 'retry', 'continuous'].includes(state.route.name)) result = await request(`/api/chapters/${state.route.chapterId}`);
    else if (state.route.name === 'settings') result = await request('/api/settings');
    if (routeVersion !== state.routeVersion || requestId !== newestRequest) return;
    if (state.route.name === 'home') state.chapters = result.chapters;
    else if (['chapter', 'retry', 'continuous'].includes(state.route.name)) {
      acceptDetail(result, { confirmTranscriptionPreference: true }); state.apiKeyConfigured = result.apiKeyConfigured;
      const item = result.items.find((item) => item.id === state.route.itemId);
      state.continueTaskId = resumeTask(result.chapter.id, item?.id);
    }
    else if (state.route.name === 'settings') { state.settings = result; state.apiKeyConfigured = result.apiKeyConfigured; }
    state.pageError = null;
  } catch (error) {
    if (routeVersion !== state.routeVersion || requestId !== newestRequest) return;
    const message = showError(error);
    // Keep previously loaded practice data available during a lost connection.
    if (showLoading || !state.detail && state.route.name !== 'home') state.pageError = message;
    else toast(message, true);
  } finally {
    if (routeVersion === state.routeVersion && requestId === newestRequest) { state.loading = false; render(); }
  }
}
function navigate() {
  if (state.recording) { toast('Stop recording before switching pages.', true); history.replaceState(null, '', state.routeHash); return; }
  const nextHash = location.hash || '#/';
  const next = parseRoute(nextHash);
  if (state.pendingUpload && !recordingRouteMatches(state.pendingUpload, next)) {
    if (!confirm('This recording has not been saved. Leaving will discard the recording stored in browser memory. Leave this page?')) { history.replaceState(null, '', state.routeHash); return; }
    state.pendingUpload = null; state.uploadError = null;
  }
  const switchedChapter = next.chapterId !== state.route.chapterId;
  const leftNew = state.route.name === 'new' && next.name !== 'new';
  state.routeHash = nextHash; state.route = next; state.routeVersion += 1;
  state.pageError = null; state.formError = null; state.saving = false;
  state.editChapter = false; state.editBrief = false; state.editError = null; state.briefError = null;
  state.transcriptionPreferenceError = null;
  if (switchedChapter) { state.detail = null; state.selectedTaskIds = []; state.filter = 'all'; state.elapsedMs = 0; }
  if (leftNew) {
    state.inputVersion += 1;
    cancelInputRequest();
    restoreInputStatuses();
  }
  player.stop();
  refresh({ showLoading: true });
}
async function saveRecording(data) {
  const target = recordingTarget;
  state.recording = false; state.elapsedMs = data.durationMs;
  if (data.reason === 'max_duration') toast('Recording stopped automatically at the 30-minute limit.');
  if (data.reason === 'interrupted') toast('Microphone input was interrupted. The audio recorded so far has been kept.', true);
  if (data.durationMs < 1000 || !data.blob.size) { toast('Recording too short. Read for at least 1 second before stopping. Your previous recording has been kept.', true); render(); return; }
  state.pendingUpload = { ...data, ...target }; state.uploadError = null; render();
  await retryUpload();
}
async function retryUpload() {
  if (!state.pendingUpload || state.uploading) return;
  const pending = state.pendingUpload;
  state.uploading = true; render();
  try {
    const result = await uploadRecording(pending.chapterId, pending, pending.itemId);
    if (state.pendingUpload === pending) state.pendingUpload = null;
    state.uploadError = null;
    toast(result.recording?.transcribeStatus === 'pending'
      ? 'Recording saved locally. Listen back, then choose Send for transcription when you are ready.'
      : result.recording?.transcribeStatus === 'failed'
        ? 'Recording saved locally. Check its transcription status before trying again.'
      : 'Recording saved. Listen back while transcription is processed.');
    await refresh();
  } catch (error) { state.uploadError = showError(error); toast('Recording upload failed. Select "Retry upload" to try again.', true); }
  finally { state.uploading = false; render(); }
}
async function startRecording() {
  if (recordBlocked(state) || !state.detail || !['retry', 'continuous'].includes(state.route.name)) return;
  if (state.pendingUpload) { toast('Retry uploading your unsaved recording first.', true); return; }
  const target = captureRecordingTarget(state.detail, state.route);
  if (!target) { toast('Choose valid tasks before starting a recording.', true); return; }
  recordingTarget = target;
  player.stop(); state.recording = true; state.elapsedMs = 0; render();
  recorder = createRecorder({
    onTick(ms) { state.elapsedMs = ms; const clock = document.getElementById('record-time'); if (clock) clock.textContent = formatDuration(ms); },
    onStop: (data) => { saveRecording(data).catch((error) => { state.recording = false; toast(showError(error), true); render(); }); },
    onError: ({ reason }) => { toast(reason, true); },
  });
  try { await recorder.start(); }
  catch { state.recording = false; render(); }
}
function getRecording(id) {
  if (state.detail?.chapterRecording?.id === id) return { recording: state.detail.chapterRecording, label: `${state.detail.chapter.title} · Chapter recording` };
  if (state.detail?.batchRecording?.id === id) return { recording: state.detail.batchRecording, label: `${state.detail.chapter.title} · Full continuous recording` };
  const item = state.detail?.items.find((entry) => entry.recording?.id === id);
  return item ? { recording: item.recording, label: `${taskLabel(item)} · Individual task recording` } : null;
}
root.addEventListener('input', (event) => {
  const node = event.target;
  if (node.dataset.inputSource === state.inputMode) {
    const mode = state.inputMode, statusKey = `${mode}Status`;
    const draft = activeInput(), previousStatus = state[statusKey], hadError = Boolean(state.formError);
    const editorPosition = {
      start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection,
      scrollTop: node.scrollTop, scrollLeft: node.scrollLeft,
    };
    setInputSource(mode, draft, node.value);
    state.inputVersion += 1;
    cancelInputRequest();
    state[statusKey] = newView.inputDraftStatus(mode, draft);
    state.formError = null;
    if (previousStatus !== state[statusKey] || hadError) {
      render();
      // A status change replaces the editor. Keep typing in the same place,
      // including when undo restores the exact text from a successful Send.
      const editor = document.getElementById(node.id);
      if (editor) {
        editor.focus({ preventScroll: true });
        if (typeof editorPosition.start === 'number' && typeof editor.setSelectionRange === 'function') {
          editor.setSelectionRange(editorPosition.start, editorPosition.end, editorPosition.direction);
        }
        editor.scrollTop = editorPosition.scrollTop;
        editor.scrollLeft = editorPosition.scrollLeft;
      }
    }
    else {
      const prefix = mode === 'pdf' ? 'pdf-extraction' : 'custom-source';
      const count = document.getElementById(`${prefix}-count`); if (count) count.textContent = node.value.length.toLocaleString('en-US');
      const words = document.getElementById(`${prefix}-words`); if (words) words.textContent = countWords(node.value).toLocaleString('en-US');
      const send = root.querySelector(`[data-action="${mode}-send"]`); if (send) send.disabled = !newView.canSendInput(mode, draft, state[statusKey]) || state.apiKeyConfigured === false;
    }
    return;
  }
  if (node.dataset.inputContextDraft === state.inputMode) {
    activeInput().contextDraft = node.value;
    const count = document.getElementById(`${state.inputMode}-context-count`); if (count) count.textContent = countWords(node.value).toLocaleString('en-US');
    return;
  }
  if (node.dataset.draft === 'new') activeInput()[node.name] = node.value;
  if (node.dataset.draft === 'chapter') state.chapterDraft[node.name] = node.value;
  if (node.dataset.draft === 'brief') { state.briefDraft[node.name] = node.value; const count = document.getElementById('brief-context-count'); if (count) count.textContent = countWords(node.value).toLocaleString('en-US'); }
  if (node.dataset.taskScope) {
    const scope = node.dataset.taskScope;
    if (scope !== 'edit' && (scope !== state.inputMode || newView.inputDraftStatus(scope, activeInput()) !== 'done'
      || ['extracting', 'structuring'].includes(state[`${scope}Status`]))) return;
    const tasks = scope === 'edit' ? state.chapterDraft.tasks : activeInput().tasks;
    const task = tasks[Number(node.dataset.taskIndex)];
    if (task && ['text', 'speaker', 'timestamp'].includes(node.dataset.taskField)) task[node.dataset.taskField] = node.value;
  }
});
root.addEventListener('change', async (event) => {
  if (event.target.hasAttribute('data-auto-transcribe')) {
    if (!state.detail || transcriptionPreferenceBlocked(state)) return;
    const chapterId = state.detail.chapter.id, routeVersion = state.routeVersion;
    const requestId = ++preferenceRequest, autoTranscribe = event.target.checked;
    let reconciled = false;
    state.savingTranscriptionPreference = true;
    state.transcriptionPreferenceChapterId = chapterId;
    state.autoTranscribeDraft = autoTranscribe;
    state.transcriptionPreferenceError = null;
    newestRequest += 1;
    render();
    try {
      const result = await jsonRequest(`/api/chapters/${chapterId}`, 'PATCH', { autoTranscribe });
      if (requestId === preferenceRequest && routeVersion === state.routeVersion && state.detail?.chapter.id === chapterId) {
        newestRequest += 1;
        acceptDetail(result);
        state.apiKeyConfigured = result.apiKeyConfigured;
      }
    } catch (error) {
      if (requestId === preferenceRequest) {
        state.unconfirmedTranscriptionPreferences.add(chapterId);
        if (state.route.chapterId === chapterId && state.detail?.chapter.id === chapterId) {
          state.transcriptionPreferenceError = `Could not confirm the recording preference. ${showError(error)}`;
          reconciled = true;
          await refresh();
        }
      }
    } finally {
      if (requestId === preferenceRequest) {
        if (!reconciled && routeVersion !== state.routeVersion) {
          state.unconfirmedTranscriptionPreferences.add(chapterId);
          if (state.detail?.chapter.id === chapterId) await refresh();
        }
        state.savingTranscriptionPreference = false;
        state.autoTranscribeDraft = null;
        render();
      }
    }
    return;
  }
  if (event.target.dataset.selectTask) {
    if (state.recording || state.uploading || !state.detail) return;
    const id = Number(event.target.dataset.selectTask);
    if (!state.detail.items.some(item => item.id === id)) return;
    const selected = new Set(state.selectedTaskIds);
    if (event.target.checked) selected.add(id); else selected.delete(id);
    state.selectedTaskIds = state.detail.items.filter(item => selected.has(item.id)).map(item => item.id);
    render();
    return;
  }
  if (event.target.id === 'rebuild-tasks') { state.chapterDraft.rebuild = event.target.checked; return; }
  if (event.target.id !== 'pdf-input' || !event.target.files[0]) return;
  if (state.inputMode !== 'pdf') return;
  const file = event.target.files[0], valid = validatePdfFile(file);
  const context = { routeVersion: state.routeVersion, inputVersion: ++state.inputVersion };
  cancelInputRequest();
  if (!valid.ok) {
    state.inputDrafts.pdf.replacementFailed = true;
    state.inputDrafts.pdf.failedFilename = file.name;
    state.formError = valid.message; state.pdfStatus = 'failed'; render(); return;
  }
  const controller = new AbortController();
  activeInputAbortController = controller;
  const titleBefore = state.inputDrafts.pdf.title;
  state.pdfStatus = 'extracting'; state.formError = null; render();
  try {
    const result = await uploadPdf(file, { signal: controller.signal });
    if (!canAcceptPdfResult(state, context)) return;
    const source = newView.pdfReviewSource(result, file.name);
    Object.assign(state.inputDrafts.pdf, source, { sourceImportId: result.importId, importId: '', tasks: [], structuredText: null,
      recognitionContext: '', editContext: false, contextDraft: '', contextError: null });
    if (state.inputDrafts.pdf.title === titleBefore) state.inputDrafts.pdf.title = newView.filenameTitle(file.name);
    state.pdfStatus = 'editable'; render();
  } catch (error) {
    if (!canAcceptPdfResult(state, context)) return;
    state.inputDrafts.pdf.replacementFailed = true;
    state.inputDrafts.pdf.failedFilename = file.name;
    state.pdfStatus = 'failed'; state.formError = `PDF extraction failed. ${showError(error)}`; render();
  } finally {
    if (activeInputAbortController === controller) activeInputAbortController = null;
  }
});
root.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  try {
    if (action === 'scroll-top' || action === 'scroll-bottom') {
      const page = document.scrollingElement ?? document.documentElement;
      window.scrollTo({ top: action === 'scroll-top' ? 0 : page.scrollHeight, behavior: 'auto' });
      return;
    }
    if (action === 'select-all-tasks' && state.detail && !state.recording && !state.uploading) {
      state.selectedTaskIds = state.detail.items.map(item => item.id); render();
    }
    if (action === 'clear-task-selection' && !state.recording && !state.uploading) {
      state.selectedTaskIds = []; render();
    }
    if (action === 'input-mode' && ['pdf', 'custom'].includes(button.dataset.mode) && button.dataset.mode !== state.inputMode) {
      state.inputMode = button.dataset.mode; state.inputVersion += 1;
      cancelInputRequest();
      state.formError = null; restoreInputStatuses(); render();
    }
    if (action === 'pdf-keep-previous') {
      const draft = state.inputDrafts.pdf;
      if (state.inputMode !== 'pdf' || state.pdfStatus === 'extracting' || !newView.canKeepPreviousPdfDraft(draft)) return;
      draft.replacementFailed = false; draft.failedFilename = '';
      state.formError = null; state.pdfStatus = newView.pdfDraftStatus(draft); render();
    }
    if (['pdf-send', 'custom-send'].includes(action)) {
      const mode = action === 'pdf-send' ? 'pdf' : 'custom', statusKey = `${mode}Status`, draft = state.inputDrafts[mode];
      if (state.inputMode !== mode || !newView.canSendInput(mode, draft, state[statusKey]) || state.apiKeyConfigured === false) return;
      const sourceText = inputSourceText(mode, draft);
      const context = { inputMode: mode, routeVersion: state.routeVersion, inputVersion: ++state.inputVersion };
      cancelInputRequest();
      const controller = new AbortController(); activeInputAbortController = controller;
      state[statusKey] = 'structuring'; state.formError = null; render();
      try {
        const result = await structureText({ inputMode: mode, sourceText,
          ...(mode === 'pdf' ? { importId: draft.sourceImportId || draft.importId } : {}) }, { signal: controller.signal });
        if (!canAcceptInputResult(state, context) || inputSourceText(mode, draft) !== sourceText) return;
        if (result.inputMode !== mode || result.sourceText !== sourceText) throw new Error('AI returned a result for different source text. Click Send to try again.');
        const checked = validateBrief({ recognitionContext: result.recognitionContext });
        if (!checked.ok || !result.recognitionContext?.trim()) throw new Error('AI returned invalid recognition context. Click Send to try again.');
        const tasks = validateTasks(result.tasks);
        if (!tasks.ok || !result.importId) throw new Error('AI returned invalid tasks. Click Send to try again.');
        Object.assign(draft, { tasks: tasks.value.map(editableTask), importId: result.importId, structuredText: sourceText,
          recognitionContext: checked.value.recognitionContext, editContext: false, contextDraft: '', contextError: null });
        state[statusKey] = 'done'; render();
      } catch (error) {
        if (!canAcceptInputResult(state, context)) return;
        state[statusKey] = newView.inputDraftStatus(mode, draft);
        state.formError = `Task generation failed. ${showError(error)}`; render();
      } finally { if (activeInputAbortController === controller) activeInputAbortController = null; }
    }
    const contextAction = action.match(/^(pdf|custom)-context-(edit|save|cancel)$/u);
    if (contextAction) {
      const [, mode, operation] = contextAction, draft = state.inputDrafts[mode];
      if (state.inputMode !== mode || ['extracting', 'structuring'].includes(state[`${mode}Status`])) return;
      if (operation === 'edit') {
        if (newView.inputReviewBlocked(mode, draft, state[`${mode}Status`])) return;
        draft.editContext = true; draft.contextDraft = draft.recognitionContext ?? ''; draft.contextError = null;
      } else if (operation === 'save') {
        const valid = validateBrief({ recognitionContext: draft.contextDraft });
        if (!valid.ok) draft.contextError = valid.message;
        else { draft.recognitionContext = valid.value.recognitionContext; draft.editContext = false; draft.contextError = null; }
      } else { draft.editContext = false; draft.contextError = null; }
      render();
    }
    if (action === 'task-add' || action === 'task-remove') {
      const scope = button.dataset.taskScope;
      if (scope !== 'edit' && (scope !== state.inputMode || newView.inputDraftStatus(scope, activeInput()) !== 'done'
        || ['extracting', 'structuring'].includes(state[`${scope}Status`]))) return;
      const tasks = scope === 'edit' ? state.chapterDraft.tasks : activeInput().tasks;
      const index = Number(button.dataset.taskIndex);
      if (action === 'task-add') tasks.splice(index + 1, 0, { text: '', speaker: '', timestamp: '' });
      else if (tasks.length > 1) tasks.splice(index, 1);
      render();
    }
    if (action === 'record') await startRecording();
    if (action === 'stop') await recorder?.stop();
    if (action === 'upload-retry') await retryUpload();
    if (action === 'refresh') await refresh({ showLoading: true });
    if (action === 'filter') { state.filter = button.dataset.filter; render(); }
    if (action === 'sample') {
      if (state.inputMode !== 'custom') return;
      state.inputVersion += 1; cancelInputRequest();
      const draft = activeInput();
      if (!draft.title) draft.title = 'A little conversation';
      setInputSource('custom', draft, "[00:18] Host: Connection matters more than perfection. You don't have to know every word to start a conversation.\n\n[00:42] Guest: Take a breath, listen, and try again. What would you like to talk about today?");
      state.customStatus = newView.inputDraftStatus('custom', draft);
      state.formError = null; render();
    }
    if (action === 'play' && !state.recording) {
      const match = getRecording(Number(button.dataset.recordingId));
      if (match && await player.play(match.recording, match.label)) { state.unplayableIds.delete(match.recording.id); render(); }
    }
    if (action === 'retranscribe') {
      const id = Number(button.dataset.recordingId), match = getRecording(id);
      if (!match || manualTranscriptionBlocked(match.recording, state)) return;
      const routeVersion = state.routeVersion, chapterId = state.detail.chapter.id;
      state.sendingRecordingIds.add(id); render();
      try {
        await jsonRequest(`/api/recordings/${id}/retranscribe`, 'POST');
        if (state.route.chapterId === chapterId && state.detail?.chapter.id === chapterId) {
          const current = getRecording(id);
          if (current) Object.assign(current.recording, { transcribeStatus: 'transcribing', transcribeError: null });
          await refresh();
        }
      } catch (error) {
        if (routeVersion === state.routeVersion) toast(showError(error), true);
      } finally {
        state.sendingRecordingIds.delete(id);
        render();
      }
    }
    if (action === 'edit') {
      state.editChapter = true;
      state.chapterDraft = { title: state.detail.chapter.title, script: state.detail.chapter.script, tasks: state.detail.items.map(editableTask), rebuild: false };
      render();
    }
    if (action === 'edit-cancel') { state.editChapter = false; state.editError = null; render(); }
    if (action === 'delete') {
      if (!confirm(`Delete "${state.detail.chapter.title}" and all its recordings, comparisons, and practice logs?`)) return;
      await request(`/api/chapters/${state.detail.chapter.id}`, { method: 'DELETE' }); location.hash = '#/';
    }
    if (action === 'brief-edit') {
      state.editBrief = true; state.briefError = null;
      state.briefDraft = { recognitionContext: recognitionContext(state.detail.chapter) }; render();
    }
    if (action === 'brief-cancel') { state.editBrief = false; render(); }
    if (action === 'brief-regenerate') {
      const chapter = state.detail.chapter;
      if ((chapter.briefSummary || chapter.briefKeywords.length) && !confirm('Generating a new brief will replace the current chapter brief. Continue?')) return;
      await jsonRequest(`/api/chapters/${chapter.id}/brief/regenerate`, 'POST'); await refresh();
    }
  } catch (error) { toast(showError(error), true); }
});
root.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.saving) return;
  const id = event.target.id;
  if (!['new-chapter-form', 'edit-chapter-form', 'brief-form'].includes(id)) return;
  let payload;
  if (id === 'brief-form') {
    const valid = validateBrief({ recognitionContext: state.briefDraft.recognitionContext });
    if (!valid.ok) { state.briefError = valid.message; render(); return; }
    payload = valid.value;
  } else {
    let valid;
    if (id === 'new-chapter-form') {
      if (['extracting', 'structuring'].includes(state[`${state.inputMode}Status`])) return;
      if (newView.inputReviewBlocked(state.inputMode, activeInput(), state[`${state.inputMode}Status`])) {
        state.formError = 'Review the full text and click Send to generate current tasks and recognition context. Save any context edits before creating the chapter.';
        render(); return;
      }
      valid = chapterPayload(state.inputMode, activeInput());
    } else if (['pdf', 'custom'].includes(state.detail.chapter.inputMode)) {
      const tasks = validateTasks(state.chapterDraft.tasks);
      valid = tasks.ok ? validateChapter({ title: state.chapterDraft.title, script: tasksToScript(tasks.value) }) : tasks;
      if (valid.ok) valid.value = { title: valid.value.title, tasks: tasks.value.map(editableTask) };
    } else valid = validateChapter(state.chapterDraft);
    if (!valid.ok) { state[id === 'new-chapter-form' ? 'formError' : 'editError'] = valid.message; render(); return; }
    payload = valid.value;
    if (id === 'edit-chapter-form') {
      const paragraphTasks = ['pdf', 'custom'].includes(state.detail.chapter.inputMode);
      const changed = paragraphTasks ? JSON.stringify(payload.tasks) !== JSON.stringify(state.detail.items.map(editableTask))
        : payload.script !== state.detail.chapter.script || state.chapterDraft.rebuild;
      const hasPractice = state.detail.chapterRecording || state.detail.batchRecording || state.detail.comparison || state.detail.items.some(taskPracticed);
      if (changed && hasPractice && !confirm('Changing the content will rebuild paragraph tasks, reset task results, and remove task recordings. Continuous recordings, earlier chapter recordings, and practice logs will be kept. Save changes?')) return;
      if (!changed) { delete payload.script; delete payload.tasks; }
    }
  }
  const routeVersion = state.routeVersion;
  state.saving = true; render();
  try {
    if (id === 'new-chapter-form') {
      const result = await jsonRequest('/api/chapters', 'POST', payload);
      if (routeVersion !== state.routeVersion) return;
      state.inputDrafts[state.inputMode] = blankInputs()[state.inputMode];
      state[`${state.inputMode}Status`] = 'idle'; state.inputVersion += 1;
      toast('Chapter created. Choose your first task to start practicing.'); location.hash = `#/chapters/${result.chapter.id}`;
    } else if (id === 'edit-chapter-form') {
      const result = await jsonRequest(`/api/chapters/${state.detail.chapter.id}`, 'PATCH', payload);
      if (routeVersion !== state.routeVersion) return;
      acceptDetail(result); state.editChapter = false; toast('Chapter saved.');
    } else {
      const result = await jsonRequest(`/api/chapters/${state.detail.chapter.id}/brief`, 'PUT', payload);
      if (routeVersion !== state.routeVersion) return;
      acceptDetail(result); state.editBrief = false; toast('Chapter brief saved.');
    }
  } catch (error) {
    if (routeVersion !== state.routeVersion) return;
    state[id === 'new-chapter-form' ? 'formError' : id === 'edit-chapter-form' ? 'editError' : 'briefError'] = showError(error);
  } finally {
    if (routeVersion === state.routeVersion) { state.saving = false; render(); }
  }
});
dock.addEventListener('click', (event) => {
  const action = event.target.closest('[data-player]')?.dataset.player;
  if (!state.recording && ['pause', 'resume', 'stop'].includes(action)) player[action]();
});
window.addEventListener('hashchange', navigate);
window.addEventListener('beforeunload', (event) => {
  if (state.recording || state.pendingUpload) { event.preventDefault(); event.returnValue = ''; }
});
subscribeEvents(({ chapterId }) => {
  if (state.route.name !== 'home' && state.route.chapterId !== chapterId) return;
  clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh(), 30);
}, () => { if (!state.loading) refresh(); });
request('/api/health').then((health) => { state.apiKeyConfigured = health.apiKeyConfigured; render(); }).catch(showError);
refresh({ showLoading: true });
