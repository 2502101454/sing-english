import { parseTasks, validateTasks, tasksToScript } from '../../src/core/taskParser.js';
import { validateBrief } from './briefRules.js';
import { validateChapter } from './utils.js';

export { parseTasks, validateTasks, tasksToScript };
export const taskLabel = (item) => [`Task ${String(item.seq).padStart(2, '0')}`, item.timestamp, item.speaker].filter(Boolean).join(' · ');
export const taskPracticed = (item) => Boolean(item.practiced || item.comparedAt || item.recording || item.batchRecordingId || item.passed);
export const taskCompared = (item) => Boolean(item.comparedAt || item.recording?.compareStatus === 'compared' || item.passed);
export const taskStatus = (item) => item.passed ? 'Passed' : taskCompared(item) ? 'Needs practice' : taskPracticed(item) ? 'Recorded' : 'Not practiced';

export function chooseContinueTask(items, savedId) {
  const saved = items.find((item) => item.id === Number(savedId));
  if (saved && !saved.passed) return saved;
  return items.find((item) => !taskPracticed(item)) ?? items.find((item) => !item.passed) ?? saved ?? items[0];
}
const blankInput = () => ({ title: '', sourceText: '', tasks: [], importId: '', structuredText: null, recognitionContext: '' });
export const blankInputs = () => ({ pdf: { ...blankInput(), sourceImportId: '', extractionText: '' }, custom: blankInput() });
export const inputSourceText = (mode, draft) => (mode === 'pdf' ? draft.extractionText ?? draft.sourceText : draft.sourceText ?? draft.script) ?? '';
export function setInputSource(mode, draft, text) {
  draft.sourceText = text;
  if (mode === 'pdf') draft.extractionText = text;
}
export function hasCurrentStructure(mode, draft) {
  const source = inputSourceText(mode, draft);
  return Boolean(draft.importId && draft.tasks?.length && typeof source === 'string' && source.trim()
    && source.length <= 50000 && draft.structuredText === source);
}

export function chapterPayload(mode, draft) {
  if (!['pdf', 'custom'].includes(mode) || !hasCurrentStructure(mode, draft)) return { ok: false, message: 'Review the full text and click Send to generate current tasks and recognition context first.' };
  if (mode === 'pdf' && draft.replacementFailed) return { ok: false, message: 'Keep the previous PDF draft or upload another PDF before creating the chapter.' };
  if (draft.editContext) return { ok: false, message: 'Save or cancel your recognition context edits before creating the chapter.' };
  const context = validateBrief({ recognitionContext: draft.recognitionContext });
  if (!context.ok) return context;
  const tasks = validateTasks(draft.tasks);
  if (!tasks.ok) return tasks;
  const checked = validateChapter({ title: draft.title, script: tasksToScript(tasks.value) });
  if (!checked.ok) return checked;
  const sourceText = inputSourceText(mode, draft);
  return { ok: true, value: { inputMode: mode, importId: draft.importId, title: checked.value.title, sourceText,
    tasks: tasks.value.map((item) => ({ text: item.text ?? item.displayText, speaker: item.speaker, timestamp: item.timestamp })),
    ...(mode === 'pdf' ? { extractionText: sourceText } : {}), recognitionContext: context.value.recognitionContext } };
}
export function canAcceptInputResult({ routeVersion, inputVersion, inputMode }, request) {
  return inputMode === request.inputMode && routeVersion === request.routeVersion && inputVersion === request.inputVersion;
}
export function canAcceptPdfResult(state, request) {
  return canAcceptInputResult(state, { ...request, inputMode: 'pdf' });
}
