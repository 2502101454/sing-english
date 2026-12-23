import { escapeHtml as e } from '../lib/utils.js';
import { hasCurrentStructure, inputSourceText, taskLabel } from '../lib/tasks.js';
import { countWords } from '../lib/briefRules.js';
import { taskEditor } from './taskEditor.js';

export function hasCompletePdfCoverage(coverage) {
  return Boolean(coverage && typeof coverage === 'object' && !Array.isArray(coverage)
    && Number.isSafeInteger(coverage.pageCount) && coverage.pageCount > 0 && coverage.pageCount <= 100
    && Number.isSafeInteger(coverage.processedPages) && coverage.processedPages === coverage.pageCount);
}
export const validExtractionText = text => typeof text === 'string' && text.trim().length > 0 && text.length <= 50000;
export const filenameTitle = filename => String(filename ?? '').split(/[\\/]/u).at(-1).slice(0, 100);
export function pdfReviewSource(result, filename) {
  if (result?.coverage !== undefined && !hasCompletePdfCoverage(result.coverage)) throw new Error('The PDF was not fully processed. Upload it again before continuing.');
  if (result?.extractionText !== undefined && !validExtractionText(result.extractionText)) throw new Error('The extracted PDF text must contain between 1 and 50,000 characters.');
  return { sourceFilename: filename, extractionText: result?.extractionText, sourceText: result?.extractionText,
    coverage: result?.coverage === undefined ? undefined : { pageCount: result.coverage.pageCount, processedPages: result.coverage.processedPages },
    replacementFailed: false, failedFilename: '' };
}
export function inputDraftStatus(mode, draft) {
  if (mode === 'pdf' && (draft.replacementFailed || draft.coverage !== undefined && !hasCompletePdfCoverage(draft.coverage))) return 'failed';
  if (hasCurrentStructure(mode, draft)) return 'done';
  if (validExtractionText(inputSourceText(mode, draft)) && (mode === 'custom' || draft.sourceImportId || draft.importId)) return 'editable';
  return 'idle';
}
export const pdfDraftStatus = draft => inputDraftStatus('pdf', draft);
export function inputReviewBlocked(mode, draft, status) {
  return ['failed', 'extracting', 'structuring'].includes(status) || inputDraftStatus(mode, draft) !== 'done' || Boolean(draft.editContext);
}
export const pdfReviewBlocked = (draft, status) => inputReviewBlocked('pdf', draft, status);
export function canKeepPreviousPdfDraft(draft) {
  return Boolean(draft.sourceImportId || draft.importId) && validExtractionText(draft.extractionText)
    && (draft.coverage === undefined || hasCompletePdfCoverage(draft.coverage));
}
export function canSendInput(mode, draft, status) {
  return (mode === 'pdf' ? canKeepPreviousPdfDraft(draft) && !draft.replacementFailed : validExtractionText(inputSourceText(mode, draft))) && !draft.editContext
    && !['extracting', 'structuring'].includes(status);
}
export const canSendPdf = (draft, status) => canSendInput('pdf', draft, status);
function contextPanel(mode, draft, busy) {
  const text = draft.editContext ? draft.contextDraft ?? '' : draft.recognitionContext ?? '';
  return `<section class="pdf-context"><h2>Recognition context</h2><p class="field-hint">AI-generated background and key terms for audio transcription. Keep it about the topic, never the task answers. Maximum: 300 words in total.</p><p class="field-hint">Key terms must appear in the transcript as exact words or phrases. Background may use independent wording.</p><label class="field"><span class="field-label">Background and key terms <span><span id="${mode}-context-count">${countWords(text).toLocaleString('en-US')}</span> / 300 words</span></span><textarea id="${mode}-recognition-context" aria-label="Recognition context" rows="6" ${draft.editContext ? `data-${mode}-context-draft data-input-context-draft="${mode}"` : 'readonly'}>${e(text)}</textarea></label>${draft.contextError ? `<p class="inline-error" role="alert">${e(draft.contextError)}</p>` : ''}<div class="panel-actions">${draft.editContext ? `<button type="button" class="small" data-action="${mode}-context-save">Save context</button><button type="button" class="quiet small" data-action="${mode}-context-cancel">Cancel</button>` : `<button type="button" class="secondary small" data-action="${mode}-context-edit" ${busy ? 'disabled' : ''}>Edit</button>`}</div></section>`;
}
function sourceReview(state, mode, draft) {
  const status = state[`${mode}Status`], sourceText = inputSourceText(mode, draft), pdf = mode === 'pdf';
  const extracting = status === 'extracting', structuring = status === 'structuring';
  const busy = extracting || structuring || state.saving, current = inputDraftStatus(mode, draft) === 'done';
  const hasSource = !pdf || typeof sourceText === 'string' && Boolean(draft.sourceImportId || draft.importId);
  const prefix = pdf ? 'pdf-extraction' : 'custom-source', label = pdf ? 'Extracted PDF text' : 'Full text';
  return `${hasSource ? `<label class="field"><span class="field-label">${label} <span><span id="${prefix}-count">${sourceText.length.toLocaleString('en-US')}</span> / 50,000 characters · <span id="${prefix}-words">${countWords(sourceText).toLocaleString('en-US')}</span> words</span></span><textarea class="script-editor" id="${prefix}-text" name="${pdf ? 'extractionText' : 'sourceText'}" aria-label="${label}" data-draft="new" data-input-source="${mode}" rows="18" maxlength="50000" ${extracting || state.saving ? 'disabled' : ''} placeholder="Separate paragraphs with a blank line. Keep speaker names and timestamps when available. A paragraph can contain several sentences.">${e(sourceText)}</textarea><span class="field-hint">Review the full text and its paragraph breaks, speaker names, and times before sending. One paragraph or continuous speaker turn can contain several sentences. Editing this text requires sending it again.</span></label>
      <div class="panel-actions"><button type="button" data-action="${mode}-send" ${!canSendInput(mode, draft, status) || state.apiKeyConfigured === false || state.saving ? 'disabled' : ''}>${structuring ? '<span class="spinner"></span>Sending…' : 'Send'}</button><span class="field-hint">Send the reviewed text to AI once to generate paragraph tasks and recognition context.</span></div>${state.apiKeyConfigured === false ? `<p class="field-hint">${pdf ? 'Local extraction' : 'Writing and editing text'} is available without an API key. Configure OPENAI_API_KEY to use Send.</p>` : ''}
      ${structuring ? '<p class="field-hint" role="status">Generating tasks and recognition context from your reviewed text. Editing the text cancels this request.</p>' : ''}` : '<div class="input-empty"><p>Upload a PDF to extract its full text locally.</p><span class="field-hint">You can edit the text before sending anything to AI.</span></div>'}
    ${draft.tasks?.length ? `${current && !draft.replacementFailed ? `<p class="pdf-status">${pdf ? 'PDF ready. Review every task against your PDF' : 'Tasks ready. Review every task against your full text'} for missing words, speaker labels, times, and paragraph boundaries before creating your chapter.</p>` : '<p class="field-hint">Previous generated tasks are shown below. Click Send after editing the text to generate current tasks.</p>'}<p class="field-hint">First task: ${e(taskLabel({ ...draft.tasks[0], seq: 1 }))}<br>Last task: ${e(taskLabel({ ...draft.tasks.at(-1), seq: draft.tasks.length }))}</p>${contextPanel(mode, draft, busy || !current)}${taskEditor(draft.tasks, mode, busy || !current)}` : ''}`;
}
function pdfInput(state, draft) {
  const extracting = state.pdfStatus === 'extracting', busy = extracting || state.pdfStatus === 'structuring' || state.saving;
  const hasSource = typeof inputSourceText('pdf', draft) === 'string' && Boolean(draft.sourceImportId || draft.importId);
  return `<div class="upload-box"><div><strong class="small-text">Upload a podcast transcript PDF</strong><p class="field-hint">Extract locally, review the full text, then click Send to generate tasks and recognition context. Limit: 32 MB / 100 pages.</p></div><label class="button secondary small file-button ${busy ? 'disabled' : ''}">${extracting ? '<span class="spinner"></span>Reading PDF' : '↑ Upload PDF'}<input id="pdf-input" type="file" accept="application/pdf,.pdf" aria-label="Upload a podcast transcript PDF" ${busy ? 'disabled' : ''}></label></div>
    ${extracting ? '<p class="field-hint" role="status">Reading all PDF pages locally. Keep this page open. No AI request is sent during extraction.</p>' : ''}
    ${hasSource ? `<p class="field-hint">${draft.replacementFailed || extracting ? 'Previous source PDF' : 'Source PDF'}: <strong>${e(draft.sourceFilename ?? '')}</strong></p>${hasCompletePdfCoverage(draft.coverage) ? `<p class="field-hint">${draft.coverage.processedPages.toLocaleString('en-US')} of ${draft.coverage.pageCount.toLocaleString('en-US')} pages processed.</p>` : ''}` : ''}
    ${sourceReview(state, 'pdf', draft)}
    ${extracting && draft.tasks?.length ? '<p class="field-hint">Your previous tasks are kept until the new PDF is ready.</p>' : ''}
    ${draft.replacementFailed ? `<p class="field-hint">The latest PDF${draft.failedFilename ? ` (${e(draft.failedFilename)})` : ''} was not imported. Your previous draft is still shown.</p>${canKeepPreviousPdfDraft(draft) ? '<button type="button" class="secondary small" data-action="pdf-keep-previous">Keep previous draft</button>' : ''}` : ''}`;
}
export function render(state) {
  const mode = state.inputMode ?? 'pdf';
  const draft = state.inputDrafts?.[mode] ?? state.newDraft ?? { title: '', script: '', tasks: [] };
  const blocked = inputReviewBlocked(mode, draft, state[`${mode}Status`]);
  return `<section class="form-page"><a class="back-link" href="#/">← My chapters</a><div class="eyebrow">A NEW CHAPTER</div><h1>Your next English chapter.</h1><p class="muted">Bring a podcast transcript or your own text. Practice one complete paragraph at a time.</p>
    <div class="input-modes" role="group" aria-label="Chapter input mode">${[['pdf', 'Podcast PDF', 'Upload a transcript with speakers and times.'], ['custom', 'Custom text', 'Use your own paragraphs or dialogue.']].map(([value, label, hint]) => `<button type="button" data-action="input-mode" data-mode="${value}" aria-pressed="${mode === value}" class="input-mode ${mode === value ? 'active' : ''}" ${state.saving ? 'disabled' : ''}><strong>${label}</strong><span>${hint}</span></button>`).join('')}</div>
    <form id="new-chapter-form" class="panel form-panel"><label class="field"><span class="field-label">Chapter title <span>1–100 characters</span></span><input type="text" name="title" id="new-title" data-draft="new" value="${e(draft.title)}" placeholder="e.g. Small talk · Episode 12" maxlength="100" ${state.saving ? 'disabled' : ''} required></label>${mode === 'pdf' && draft.sourceFilename?.length > 100 ? '<p class="field-hint">The filename was shortened to fit the 100-character title limit. You can edit the title.</p>' : ''}
      ${mode === 'pdf' ? pdfInput(state, draft) : sourceReview(state, mode, draft)}
      ${state.formError ? `<div class="inline-error" role="alert">${e(state.formError)}</div>` : ''}<div class="form-actions">${mode === 'custom' ? `<button class="quiet small" type="button" data-action="sample" ${state.saving ? 'disabled' : ''}>Use a sample text</button>` : '<span class="field-hint">Review the extracted text, click Send, then review the generated tasks.</span>'}<button type="submit" ${blocked || state.saving ? 'disabled' : ''}>${state.saving ? 'Creating…' : 'Create chapter →'}</button></div>
    </form></section>`;
}
