import { escapeHtml as e } from '../lib/utils.js';
import { taskLabel } from '../lib/tasks.js';
import { orderedSelection, currentBatchRecording } from '../lib/continuous.js';
import { recordControl, recordingBlock, sentenceText, recognizedText } from './shared.js';

export function render(state) {
  const { chapter } = state.detail;
  const selection = orderedSelection(state.detail.items, state.route.itemIds);
  const back = `<a class="back-link" href="#/chapters/${chapter.id}">← Back to ${e(chapter.title)}</a>`;
  if (!selection.ok) return `<section class="retry-page">${back}<h1>Choose your tasks again</h1><p class="muted">${e(selection.message)}</p></section>`;
  const recording = currentBatchRecording(state.detail, selection.itemIds);
  const comparison = recording?.compareStatus === 'compared' ? recording.comparison : null;
  const results = new Map((comparison?.items ?? []).map(item => [item.itemId, item]));
  return `<section class="retry-page continuous-page">${back}<div class="eyebrow">READ AT YOUR OWN PACE</div><h1>Continuous reading.</h1>
    <p class="muted">${selection.items.length.toLocaleString('en-US')} selected tasks · Read them in chapter order, even when you skip a task between them.</p>
    <div class="continuous-note"><strong>One complete recording</strong><p>Speaker and time labels help you follow the text. Read only the paragraphs. Your recording is kept as a whole, with a separate text result for each selected task.</p></div>
    ${recordControl(state)}
    <div class="continuous-paragraphs">${selection.items.map(item => {
      const result = results.get(item.id);
      const display = result ? { ...item, ...result } : { ...item, unmatchedWords: [], recognizedWords: [] };
      return `<article class="panel continuous-task ${result?.passed ? 'passed' : ''}"><div class="sentence-meta"><h2>${e(taskLabel(item))}</h2>${result ? `<span class="sentence-status"><span class="status-badge ${result.passed ? '' : 'wait'}">${result.passed ? 'Passed' : 'Needs practice'}</span><span class="percent">${result.score}%</span></span>` : ''}</div><div class="sentence-text" lang="en">${sentenceText(display)}</div>${recognizedText(display)}<a class="text-link ${state.recording || state.uploading || state.pendingUpload ? 'disabled' : ''}" href="#/chapters/${chapter.id}/items/${item.id}" ${state.recording || state.uploading || state.pendingUpload ? 'aria-disabled="true" tabindex="-1"' : ''}>Practice this task separately →</a></article>`;
    }).join('')}</div>
    <section class="panel continuous-result"><h2>Your continuous recording</h2>${comparison ? `<p class="batch-score">Text match <strong>${comparison.score}%</strong> · ${comparison.passedCount} / ${comparison.totalCount} tasks passed</p>` : ''}${recordingBlock(recording, state, 'Full continuous recording')}
      ${!recording && state.detail.batchRecording ? '<p class="field-hint">A recording for another selection is saved in this chapter. Recording this selection will replace that continuous recording; individual task recordings are kept.</p>' : ''}
    </section>
    <p class="note-divider">Recording limit: 30 minutes. Audio over 25 MB can be saved but cannot be transcribed. Recognition receives only your audio, topic background, and keywords.</p>
  </section>`;
}
