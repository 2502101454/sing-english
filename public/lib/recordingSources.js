import { continuousHref, orderedSelection } from './continuous.js';

const resultLabels = {
  item: 'Individual task recording',
  batch: 'Continuous reading',
  chapter: 'Full-chapter reading',
};
const recordingLabels = {
  item: 'Individual task recording',
  batch: 'Full continuous recording',
  chapter: 'Full-chapter recording',
};

export function taskRecordingSources(item, detail) {
  const source = item.resultSource;
  const kind = Object.hasOwn(resultLabels, source?.kind) ? source.kind : null;
  const candidates = { item: item.recording, batch: detail.batchRecording, chapter: detail.chapterRecording };
  const recording = kind && candidates[kind]?.id === source.recordingId ? candidates[kind] : null;
  const entries = [];
  function add(audio, entryKind, isResult = false) {
    if (!audio || entries.some(entry => entry.recording.id === audio.id)) return;
    const selection = entryKind === 'batch' ? orderedSelection(detail.items, audio.itemIds) : null;
    entries.push({
      recording: audio, kind: entryKind, isResult, label: recordingLabels[entryKind],
      href: selection?.ok && audio.scriptVersion === detail.chapter.scriptVersion
        ? continuousHref(detail.chapter.id, selection.itemIds) : null,
    });
  }
  add(recording, kind, true);
  add(item.recording, 'item');
  if (item.batchRecordingId === detail.batchRecording?.id) add(detail.batchRecording, 'batch');
  return { kind, recording, label: resultLabels[kind] ?? 'Saved comparison', entries };
}
