import { escapeHtml as e, formatDate, filterItems, categoryMessages } from '../lib/utils.js';
import { recordBlocked, recordingBlock, sentenceText, recognizedText, resultSourceSummary, taskRecordingLinks, autoTranscribeControl } from './shared.js';
import { taskLabel, taskPracticed, taskCompared, taskStatus, chooseContinueTask } from '../lib/tasks.js';
import { taskEditor } from './taskEditor.js';
import { countWords, recognitionContext } from '../lib/briefRules.js';
import { continuousHref, orderedSelection } from '../lib/continuous.js';
function selectionPanel(state, items) {
  const selectedIds = new Set(state.selectedTaskIds ?? []);
  const selected = items.filter(item => selectedIds.has(item.id));
  const blocked = recordBlocked(state) || Boolean(state.pendingUpload);
  const valid = orderedSelection(items, selected.map(item => item.id));
  return `<section class="panel reading-selection"><div><div class="eyebrow">READ MORE WHEN YOU FEEL READY</div><h2>Read several tasks together</h2><p class="muted small-text">Choose any paragraphs below for one continuous recording. Your selection is read in chapter order.</p></div>
    <div class="selection-actions"><button type="button" class="secondary small" data-action="select-all-tasks" ${state.recording || state.uploading ? 'disabled' : ''}>Select all tasks</button><button type="button" class="quiet small" data-action="clear-task-selection" ${state.recording || state.uploading || !selected.length ? 'disabled' : ''}>Clear selection</button><span class="selection-count" role="status">${selected.length.toLocaleString('en-US')} selected</span>
    <a class="button ${!valid.ok || blocked ? 'disabled' : ''}" ${valid.ok ? `href="${continuousHref(state.detail.chapter.id, valid.itemIds)}"` : ''} ${!valid.ok || blocked ? 'aria-disabled="true" tabindex="-1"' : ''}>Read selected tasks →</a></div>
    <p class="field-hint">${selected.length < 2 ? 'Select at least two tasks, or use Practice this task for a single paragraph.' : `Selected: tasks ${selected.map(item => item.seq).join(', ')}. Filters do not change your selection.`}</p></section>`;
}
function batchPanel(state) {
  const recording = state.detail.batchRecording;
  if (!recording) return '';
  const valid = orderedSelection(state.detail.items, recording.itemIds);
  const comparison = recording.compareStatus === 'compared' ? recording.comparison : null;
  return `<section class="panel continuous-result" id="continuous-recording"><div class="eyebrow">ONE SHARED RECORDING</div><h2>Latest continuous reading</h2><p class="small-text muted">${(recording.items ?? []).map(item => e(taskLabel(item))).join('<br>')}</p>
    ${comparison ? `<p class="batch-score">Text match <strong>${comparison.score}%</strong> · ${comparison.passedCount} / ${comparison.totalCount} tasks passed</p>` : ''}
    ${recordingBlock(recording, state, 'Full continuous recording')}
    <p class="field-hint">Playback contains the full selected passage. Individual task recordings are kept separately.</p>
    ${valid.ok && recording.scriptVersion === state.detail.chapter.scriptVersion ? `<a class="text-link" href="${continuousHref(state.detail.chapter.id, valid.itemIds)}">Open this selection →</a>` : ''}</section>`;
}
function pdfSourceReference(chapter) {
  const hasSource = typeof chapter.pdfSourceText === 'string' && Boolean(chapter.pdfSourceText.trim());
  const text = hasSource ? chapter.pdfSourceText : chapter.script ?? '';
  const label = hasSource ? 'PDF transcript text' : 'Saved chapter transcript';
  const hint = hasSource
    ? 'The full text reviewed before tasks were generated is kept here for reference. This text is read only; edit individual tasks below.'
    : 'The original extracted PDF text was not stored for this earlier chapter. The saved chapter transcript is shown here for reference. This text is read only; edit individual tasks below.';
  // HTML consumes the first newline after <textarea>; add one to keep source line breaks intact.
  return `<label class="field"><span class="field-label">${label} <span>${text.length.toLocaleString('en-US')} characters</span></span><textarea class="script-editor" id="edit-pdf-source" aria-label="${label}" aria-describedby="edit-pdf-source-hint" rows="14" readonly>
${e(text)}</textarea></label><p class="field-hint" id="edit-pdf-source-hint">${hint}</p>`;
}
function editChapter(state) {
  const draft = state.chapterDraft;
  const pdf = state.detail.chapter.inputMode === 'pdf';
  const paragraphTasks = pdf || state.detail.chapter.inputMode === 'custom';
  return `<form id="edit-chapter-form" class="panel form-panel"><h2>Edit chapter</h2><label class="field"><span class="field-label">Title</span><input name="title" id="edit-title" data-draft="chapter" type="text" maxlength="100" value="${e(draft.title)}" required></label>
    ${pdf ? pdfSourceReference(state.detail.chapter) : ''}${paragraphTasks ? taskEditor(draft.tasks, 'edit') : `<label class="field"><span class="field-label">English text <span>Limit: 50,000 characters</span></span><textarea class="script-editor" name="script" id="edit-script" data-draft="chapter" maxlength="50000" required>${e(draft.script)}</textarea><p class="field-hint">Keep blank lines between paragraphs. Speaker and time labels are recognized automatically.</p></label>`}
    <p class="field-hint">Changing the content rebuilds paragraph tasks and clears current comparisons and task recordings. Continuous recordings, earlier chapter recordings, and practice history are kept. Renaming the chapter keeps all practice results.</p>
    ${state.detail.chapter.inputMode === 'legacy' ? `<label class="rebuild-option"><input type="checkbox" id="rebuild-tasks" ${draft.rebuild ? 'checked' : ''}> Rebuild this earlier chapter as paragraph tasks</label>` : ''}
    ${state.editError ? `<div class="inline-error" role="alert">${e(state.editError)}</div>` : ''}<div class="form-actions"><button type="button" class="quiet" data-action="edit-cancel">Cancel</button><button ${state.saving ? 'disabled' : ''} type="submit">Save chapter</button></div></form>`;
}
function briefPanel(state) {
  const chapter = state.detail.chapter, generating = chapter.briefStatus === 'generating';
  const context = recognitionContext(chapter);
  let status = '';
  if (generating) status = '<p class="muted small-text"><span class="spinner"></span>Generating brief… You can still record.</p>';
  if (chapter.briefStatus === 'no_api_key') status = state.detail.apiKeyConfigured
    ? '<p class="muted small-text">No brief has been generated for this chapter yet. Click Regenerate to create one.</p>'
    : '<p class="muted small-text">API key not configured. Set OPENAI_API_KEY in .env and restart the server to generate a brief.</p>';
  if (chapter.briefStatus === 'failed') {
    const failure = chapter.briefError === 'other'
      ? 'The generated context was unusable, too short for this transcript, or too close to task text. Click Regenerate to try again, or edit the context manually.'
      : categoryMessages[chapter.briefError] ?? categoryMessages.other;
    status = `<p class="small-text" style="color:var(--orange)">Brief generation failed. ${e(failure)}</p>`;
  }
  if (!status && !context) status = '<p class="muted small-text">No brief yet.</p>';
  const draft = state.editBrief ? state.briefDraft.recognitionContext ?? recognitionContext(state.briefDraft) : context;
  return `<section class="panel"><div class="eyebrow">CONTEXT, NOT THE ANSWER</div><h2>Recognition context</h2>${status}<p class="field-hint">Background and key terms for audio transcription. Generated detail adapts to transcript length. Maximum: 300 words in total.</p><p class="field-hint">Key terms must appear in the transcript as exact words or phrases. Background may use independent wording.</p>
    ${state.editBrief ? `<form id="brief-form"><label class="field"><span class="field-label">Background and key terms <span><span id="brief-context-count">${countWords(draft).toLocaleString('en-US')}</span> / 300 words</span></span><textarea id="brief-context" name="recognitionContext" data-draft="brief" aria-label="Recognition context" rows="8" ${generating ? 'disabled' : ''}>${e(draft)}</textarea></label>${state.briefError ? `<p class="inline-error" role="alert">${e(state.briefError)}</p>` : ''}<div class="panel-actions"><button class="small" type="submit" ${generating || state.saving ? 'disabled' : ''}>Save context</button><button class="quiet small" type="button" data-action="brief-cancel">Cancel</button></div></form>`
      : `<textarea aria-label="Recognition context" rows="8" readonly>${e(context)}</textarea><p class="field-hint">${countWords(context).toLocaleString('en-US')} / 300 words</p><div class="panel-actions"><button class="secondary small" type="button" data-action="brief-edit" ${generating ? 'disabled' : ''}>Edit</button><button class="quiet small" type="button" data-action="brief-regenerate" ${generating ? 'disabled' : ''}>Regenerate</button></div>`}
    <div class="note-divider"><p>The recognizer receives only this background and key terms, never the script itself.</p></div></section>`;
}
function historyPanel(log) {
  return `<section class="panel"><div class="eyebrow">PRACTICE NOTES</div><h2>Practice log</h2>${!log.length ? '<p class="muted small-text">No practice log yet. Completed transcriptions and comparisons will appear here.</p>'
    : `<ol class="practice-log">${log.map((entry) => `<li><div class="log-meta"><span>${entry.type === 'chapter' ? 'Earlier full-chapter practice' : e(taskLabel({ seq: entry.itemSeq ?? '?', speaker: entry.speaker ?? entry.itemSpeaker, timestamp: entry.timestamp ?? entry.itemTimestamp }))}</span><time>${e(formatDate(entry.createdAt))}</time></div>${entry.type === 'chapter' ? `<div class="log-result">Text match ${entry.chapterScore}% · ${entry.passedCount} / ${entry.totalCount} tasks passed</div>${entry.failedItemSeqs?.length ? `<p class="log-words">Needs practice: tasks ${e(entry.failedItemSeqs.join(', '))}</p>` : ''}`
      : `<p class="log-text">${e(entry.itemText)}</p><div class="log-result">${entry.practiceMode === 'batch' ? '<span class="batch-log-label">Continuous reading</span> · ' : ''}${entry.passed ? 'Passed' : 'Needs practice'} · Text match ${entry.score}%</div>${entry.unmatchedWords?.length ? `<p class="log-words">Unmatched: ${e(entry.unmatchedWords.join(' '))}</p>` : ''}`}</li>`).join('')}</ol>`}</section>`;
}
export function render(state) {
  const { chapter, items, chapterRecording, comparison, practiceLog = [] } = state.detail;
  const selected = filterItems(items, state.filter ?? 'all');
  const passedCount = items.filter((item) => item.passed).length;
  const practicedCount = items.filter(taskPracticed).length;
  const continueTask = chooseContinueTask(items, state.continueTaskId);
  const selectedIds = new Set(state.selectedTaskIds ?? []);
  return `<div class="chapter-page"><div class="page-top"><div><a class="back-link" href="#/">← My chapters</a><div class="eyebrow">${chapter.inputMode === 'pdf' ? 'PODCAST PDF' : chapter.inputMode === 'legacy' ? 'YOUR EARLIER CHAPTER' : 'CUSTOM TEXT'}</div><h1>${e(chapter.title)}</h1><p class="muted small-text">${items.length} task${items.length === 1 ? '' : 's'} · Created ${e(formatDate(chapter.createdAt))}</p></div><div class="page-top-actions"><button class="quiet small" type="button" data-action="edit" ${state.recording || state.uploading ? 'disabled' : ''}>Edit chapter</button><button class="danger small" type="button" data-action="delete" ${state.recording || state.uploading ? 'disabled' : ''}>Delete</button></div></div>
    ${state.editChapter ? editChapter(state) : `${autoTranscribeControl(state)}<div class="practice-layout"><div class="practice-main">
      <section class="task-progress-panel panel"><div><div class="eyebrow">YOUR PRACTICE PROGRESS</div><h2>${practicedCount} / ${items.length} tasks practiced</h2><p class="muted small-text">${passedCount} passed · Practice one paragraph or read a selection together.</p><div class="progress"><i style="width:${items.length ? 100 * passedCount / items.length : 0}%"></i></div></div>${continueTask ? `<a class="button ${recordBlocked(state) ? 'disabled' : ''}" href="#/chapters/${chapter.id}/items/${continueTask.id}" ${recordBlocked(state) ? 'aria-disabled="true" tabindex="-1"' : ''}>${practicedCount || state.continueTaskId ? 'Continue practice' : 'Start first task'} →</a>` : ''}</section>
      ${chapter.inputMode === 'legacy' ? '<p class="field-hint legacy-note">This chapter keeps its earlier task boundaries and recordings. Use Edit chapter to rebuild paragraph tasks when you are ready.</p>' : ''}
      ${selectionPanel(state, items)}
      <div class="sentence-header"><h2>Paragraph tasks <span class="count-pill">${items.length}</span></h2><div class="filters" role="group" aria-label="Filter tasks">${[['all', 'All'], ['unpracticed', 'Not practiced'], ['failed', 'Needs practice'], ['passed', 'Passed']].map(([filter, text]) => `<button type="button" data-action="filter" data-filter="${filter}" class="${(state.filter ?? 'all') === filter ? 'active' : ''}" aria-pressed="${(state.filter ?? 'all') === filter}">${text}</button>`).join('')}</div></div>
      <div class="sentence-list">${selected.length ? selected.map((item) => {
        return `<article class="sentence ${item.passed ? 'passed' : ''}"><div class="sentence-meta"><span class="task-label">${e(taskLabel(item))}</span><span class="sentence-status"><span class="status-badge ${item.passed ? '' : 'wait'}">${taskStatus(item)}</span>${taskCompared(item) ? `<span class="percent">${item.score}%</span>` : ''}</span></div>${resultSourceSummary(item, state.detail)}<label class="task-check"><input type="checkbox" data-select-task="${item.id}" aria-label="Select ${e(taskLabel(item))} for continuous reading" ${selectedIds.has(item.id) ? 'checked' : ''} ${state.recording || state.uploading ? 'disabled' : ''}><span>Read together</span></label><div class="sentence-text" lang="en">${sentenceText(item)}</div>${recognizedText(item)}<div class="sentence-bottom">${taskRecordingLinks(item, state)}<a class="button ${recordBlocked(state) ? 'disabled' : ''}" href="#/chapters/${chapter.id}/items/${item.id}" ${recordBlocked(state) ? 'aria-disabled="true" tabindex="-1"' : ''}>Practice this task →</a></div></article>`;
      }).join('') : '<div class="empty" style="padding:35px 20px"><p style="margin:0">No tasks match this filter.</p></div>'}</div>
      ${batchPanel(state)}
      ${chapterRecording ? `<details class="panel legacy-recording"><summary>Earlier full-chapter recording${comparison ? ` · Text match ${comparison.chapterScore}%` : ''}</summary>${recordingBlock(chapterRecording, state, 'Earlier chapter recording')}</details>` : ''}
      </div><aside class="practice-aside">${briefPanel(state)}${historyPanel(practiceLog)}</aside></div>`}
    <div class="page-jump" role="group" aria-label="Chapter page navigation">
      <button type="button" data-action="scroll-top" aria-label="Go to top"><span aria-hidden="true">↑</span> Top</button>
      <button type="button" data-action="scroll-bottom" aria-label="Go to bottom"><span aria-hidden="true">↓</span> Bottom</button>
    </div></div>`;
}
