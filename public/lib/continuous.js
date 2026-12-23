export function orderedSelection(items, ids) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 1000
    || ids.some(id => !Number.isSafeInteger(id) || id < 1)
    || new Set(ids).size !== ids.length) {
    return { ok: false, message: 'Select at least two different tasks to read together.' };
  }
  const wanted = new Set(ids);
  const selected = items.filter(item => wanted.has(item.id)).sort((a, b) => a.seq - b.seq);
  if (selected.length !== ids.length) {
    return { ok: false, message: 'Some selected tasks have changed. Return to the chapter and choose your tasks again.' };
  }
  return { ok: true, items: selected, itemIds: selected.map(item => item.id) };
}

export function sameSelection(left = [], right = []) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const wanted = new Set(left);
  return wanted.size === left.length && new Set(right).size === right.length && right.every(id => wanted.has(id));
}

export function continuousHref(chapterId, ids) {
  return `#/chapters/${chapterId}/continuous?items=${ids.join(',')}`;
}

export function recordingRouteMatches(target, route) {
  if (!target || target.chapterId !== route.chapterId) return false;
  if (target.kind === 'batch') return route.name === 'continuous' && sameSelection(target.itemIds, route.itemIds);
  return route.name === 'retry' && target.itemId === route.itemId;
}

export function captureRecordingTarget(detail, route) {
  if (route.name === 'continuous') {
    const selection = orderedSelection(detail.items, route.itemIds);
    return selection.ok ? { chapterId: detail.chapter.id, kind: 'batch', itemIds: [...selection.itemIds] } : null;
  }
  const item = detail.items.find(entry => entry.id === route.itemId);
  return route.name === 'retry' && item ? { chapterId: detail.chapter.id, kind: 'item', itemId: item.id } : null;
}

export function currentBatchRecording(detail, ids) {
  const recording = detail.batchRecording;
  return recording && recording.scriptVersion === detail.chapter.scriptVersion
    && sameSelection(recording.itemIds, ids) ? recording : null;
}

export function reconcileSelection(selection, previousChapter, nextDetail) {
  if (previousChapter?.id !== nextDetail.chapter.id
    || previousChapter?.scriptVersion !== nextDetail.chapter.scriptVersion) return [];
  const valid = new Set(nextDetail.items.map(item => item.id));
  return (selection ?? []).filter(id => valid.has(id));
}
