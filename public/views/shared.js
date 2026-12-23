import { escapeHtml as e, formatDuration, categoryMessages, highlightedText } from '../lib/utils.js';
import { taskCompared } from '../lib/tasks.js';
import { taskRecordingSources } from '../lib/recordingSources.js';
export function recordBlocked(state) {
  return !state.capabilities || state.recording || state.uploading || Boolean(state.pendingUpload)
    || state.savingTranscriptionPreference || transcriptionPreferenceUnconfirmed(state) || transcriptionBusy(state);
}
export const transcriptionPreferenceUnconfirmed = state =>
  Boolean(state.unconfirmedTranscriptionPreferences?.has(state.detail?.chapter.id));
export function transcriptionBusy(state) {
  return Boolean(state.sendingRecordingIds?.size)
    || state.detail?.chapterRecording?.transcribeStatus === 'transcribing'
    || state.detail?.batchRecording?.transcribeStatus === 'transcribing'
    || (state.detail?.items ?? []).some((item) => item.recording?.transcribeStatus === 'transcribing');
}
export function transcriptionPreferenceBlocked(state) {
  return state.savingTranscriptionPreference || state.recording || state.uploading
    || Boolean(state.pendingUpload) || transcriptionPreferenceUnconfirmed(state) || transcriptionBusy(state);
}
export function autoTranscribeControl(state) {
  const chapter = state.detail.chapter;
  const pending = state.savingTranscriptionPreference && state.transcriptionPreferenceChapterId === chapter.id;
  const unconfirmed = transcriptionPreferenceUnconfirmed(state);
  const enabled = pending ? state.autoTranscribeDraft : chapter.autoTranscribe === true;
  return `<section class="transcription-mode" aria-label="Recording transcription preference"><label class="transcription-switch" for="auto-transcribe"><input id="auto-transcribe" type="checkbox" role="switch" data-auto-transcribe aria-describedby="auto-transcribe-hint" ${enabled ? 'checked' : ''} ${transcriptionPreferenceBlocked(state) ? 'disabled' : ''}><span>Auto-transcribe recordings</span></label><p id="auto-transcribe-hint" class="field-hint">${unconfirmed ? 'The recording preference could not be confirmed. Refresh before recording.' : pending ? 'Saving preference…' : enabled ? 'On: new recordings are sent for transcription after saving. Previously saved recordings stay unsent.' : 'Off: record, listen, and try again locally. Choose Send for transcription when you are ready.'}</p>${unconfirmed ? '<button type="button" class="secondary small" data-action="refresh">Refresh preference</button>' : ''}${state.transcriptionPreferenceError ? `<p class="inline-error" role="alert">${e(state.transcriptionPreferenceError)}</p>` : ''}</section>`;
}
export function manualTranscriptionBlocked(recording, state) {
  return !recording || state.recording || state.uploading || Boolean(state.pendingUpload)
    || state.savingTranscriptionPreference || transcriptionBusy(state)
    || state.apiKeyConfigured === false || state.detail?.apiKeyConfigured === false
    || recording.sizeBytes > 25 * 1024 * 1024;
}
export function recordingBlock(recording, state, label = 'My recording', options = {}) {
  if (!recording) return '<p class="muted small-text">No recording yet. Record yourself and listen to your version.</p>';
  let status = '';
  if (state.sendingRecordingIds?.has(recording.id)) status = '<span class="spinner"></span>Sending for transcription. Your recording is saved and ready to play.';
  else if (recording.transcribeStatus === 'pending') status = '<span class="status-badge">Saved locally</span> Not sent for transcription. This take has not been evaluated.';
  else if (recording.transcribeStatus === 'transcribing') status = '<span class="spinner"></span>Transcribing. Your recording is saved and ready to play.';
  else if (recording.transcribeStatus === 'failed') {
    const message = recording.transcribeError === 'too_large' ? `Recording too large: ${(recording.sizeBytes / 1024 / 1024).toFixed(1)} MB. Limit: 25 MB.`
      : !state.detail?.apiKeyConfigured ? 'API key not configured. Set OPENAI_API_KEY in .env and restart the server, then try transcription again.'
      : categoryMessages[recording.transcribeError] ?? categoryMessages.other;
    status = `<span class="status-badge fail">Transcription failed</span> ${e(message)}`;
  } else status = '<span class="status-badge">Transcribed</span>';
  if (recording.compareStatus === 'stale') status += '<br>The text has changed. Record a current task to keep practicing.';
  if (recording.compareStatus === 'failed') status += '<br>Text comparison failed. Transcribe the recording again to retry.';
  const firstSend = recording.transcript === null || recording.transcript === undefined;
  const sendHint = recording.sizeBytes > 25 * 1024 * 1024
    ? 'This recording exceeds 25 MB. Keep it locally, or make a shorter recording to send for transcription.'
    : state.apiKeyConfigured === false || state.detail?.apiKeyConfigured === false
      ? 'Set OPENAI_API_KEY in .env and restart the server to send recordings for transcription.' : '';
  const unplayable = state.unplayableIds?.has(recording.id);
  return `<div class="recording-block"><div class="recording-top"><span class="muted">${e(label)} · ${formatDuration(recording.durationMs)}</span><button type="button" class="play-button" data-action="play" data-recording-id="${recording.id}" ${state.recording ? 'disabled' : ''}>▷ ${unplayable ? 'Playback failed · Retry' : 'Play recording'}</button></div>${unplayable ? '<p class="small-text" style="color:var(--orange);margin-top:10px">This recording cannot be played. Check the local file and your browser’s supported audio formats.</p>' : ''}<p class="status-line" style="margin:12px 0 8px">${status}</p>
    <button type="button" class="${firstSend ? 'secondary' : 'quiet'} small" data-action="retranscribe" data-recording-id="${recording.id}" ${manualTranscriptionBlocked(recording, state) ? 'disabled' : ''}>${state.sendingRecordingIds?.has(recording.id) ? 'Sending…' : firstSend ? 'Send for transcription' : 'Transcribe again'}</button>${sendHint ? `<p class="field-hint">${sendHint}</p>` : ''}
    ${recording.transcript !== null && recording.transcript !== undefined ? `<details class="transcript"><summary>${e(options.transcriptLabel ?? (recording.kind === 'batch' ? 'View full continuous transcript' : 'View the original transcript'))}</summary><p>${recording.transcript.trim() ? e(recording.transcript) : 'No words were recognized. Listen to your recording or transcribe it again.'}</p></details>` : ''}</div>`;
}
export function resultSourceSummary(item, detail) {
  if (!taskCompared(item)) return '';
  const source = taskRecordingSources(item, detail);
  return `<p class="result-source">Current result: <strong>${source.label}</strong>.${!source.recording ? ' The recording for this result is no longer available.' : source.kind === 'batch' ? ' The audio and transcript cover the full selected passage.' : source.kind === 'chapter' ? ' The audio and transcript cover the full chapter.' : ''}</p>`;
}
export function taskRecordingLinks(item, state) {
  const sources = taskRecordingSources(item, state.detail);
  if (!sources.entries.length) return '<span class="muted small-text">No task recording</span>';
  return `<div class="task-recordings">${sources.entries.map(entry => `<div class="task-recording-link"><span>${entry.label}${entry.isResult ? ' · Current result' : ''}</span><button type="button" class="play-button" data-action="play" data-recording-id="${entry.recording.id}" aria-label="Play ${entry.label.toLowerCase()}" ${state.recording ? 'disabled' : ''}>▷ ${state.unplayableIds?.has(entry.recording.id) ? 'Playback failed · Retry' : entry.kind === 'batch' ? 'Play full continuous recording' : `Play ${formatDuration(entry.recording.durationMs)}`}</button>${entry.href ? `<a class="text-link" href="${entry.href}">Open continuous reading →</a>` : ''}</div>`).join('')}</div>`;
}
export function taskRecordingBlocks(item, state) {
  const sources = taskRecordingSources(item, state.detail);
  if (!sources.entries.length) return recordingBlock(null, state);
  return sources.entries.map(entry => `<section class="task-recording-section"><h2>${entry.isResult ? 'Current result recording' : entry.label}</h2>${entry.kind === 'batch' ? '<p class="field-hint">This shared audio contains every selected task in order. The transcript is for the full passage.</p>' : entry.kind === 'chapter' ? '<p class="field-hint">This shared audio and transcript contain the full chapter.</p>' : ''}${recordingBlock(entry.recording, state, entry.label, { transcriptLabel: entry.kind === 'batch' ? 'View full continuous transcript' : entry.kind === 'chapter' ? 'View full-chapter transcript' : 'View individual task transcript' })}${entry.href ? `<a class="text-link" href="${entry.href}">Open continuous reading →</a>` : ''}</section>`).join('');
}
export function recordControl(state, isItem = true) {
  const batch = state.route?.name === 'continuous';
  return `${autoTranscribeControl(state)}<div class="recorder-panel"><div><h2>${batch ? 'Record selected tasks' : isItem ? 'Record this task' : 'Record chapter'}</h2><p>${state.recording ? 'Recording. Click stop when you finish; your recording will be saved locally.' : batch ? 'Read the selected paragraphs in order, then listen to the complete recording.' : 'Read this paragraph aloud, then listen to your version.'}</p></div><div class="recorder-actions"><span class="record-time" id="record-time">${formatDuration(state.elapsedMs)}</span>
    ${state.recording ? '<button class="record active" type="button" data-action="stop">Stop recording</button>'
      : `<button class="record" type="button" data-action="record" ${recordBlocked(state) ? 'disabled' : ''}>${state.uploading ? 'Saving…' : 'Start recording'}</button>`}</div></div>
    ${state.pendingUpload ? `<div class="pending-upload"><span>This recording has not been uploaded. It is temporarily held in your browser.${state.uploadError ? `<br>${e(state.uploadError)}` : ''}</span><button class="secondary small" type="button" data-action="upload-retry" ${state.uploading ? 'disabled' : ''}>Retry upload</button></div>` : ''}`;
}
export function sentenceText(item) {
  return highlightedText(item.displayText, item.unmatchedWords, { skipSpeakerPrefix: item.displayText !== item.compareText });
}
export function recognizedText(item) {
  return item.recognizedWords?.length ? `<p class="recognized">Also recognized in this passage: <span>${e(item.recognizedWords.join(' '))}</span></p>` : '';
}
