export class ServerUnreachableError extends Error {
  constructor() { super('Cannot connect to the local server. Run bash sing-english-finch.sh start in the project directory, then refresh this page.'); this.name = 'ServerUnreachableError'; }
}
export class ApiError extends Error {
  constructor(error, status) { super(error?.message ?? 'The request failed. Please try again.'); Object.assign(this, error, { status }); this.name = 'ApiError'; }
}
function canceledRequest() {
  const error = new Error('The request was canceled.');
  error.name = 'AbortError';
  return error;
}
export async function request(path, { timeoutMs = 10000, signal: callerSignal, ...options } = {}) {
  if (callerSignal?.aborted) throw canceledRequest();
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  callerSignal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try { response = await fetch(path, { ...options, signal: controller.signal }); }
    catch {
      if (callerSignal?.aborted) throw canceledRequest();
      throw new ServerUnreachableError();
    }
    if (response.status === 204) return null;
    let result;
    try { result = await response.json(); }
    catch {
      if (callerSignal?.aborted) throw canceledRequest();
      if (!response.ok) throw new ApiError({ message: `The local server returned an error (${response.status}).` }, response.status);
      throw new ServerUnreachableError();
    }
    if (!response.ok) throw new ApiError(result.error, response.status);
    return result;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', abortFromCaller);
  }
}
export const jsonRequest = (path, method, data) => request(path, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: data === undefined ? undefined : JSON.stringify(data),
});
export function uploadRecording(chapterId, data, itemId) {
  const kind = data.kind === 'batch' ? 'batch' : itemId ? 'item' : 'chapter';
  const params = new URLSearchParams({ kind, durationMs: String(Math.round(data.durationMs)) });
  if (kind === 'batch') params.set('itemIds', data.itemIds.join(','));
  else if (itemId) params.set('itemId', String(itemId));
  return request(`/api/chapters/${chapterId}/recordings?${params}`, { method: 'POST', headers: { 'Content-Type': data.mimeType }, body: data.blob });
}
export function uploadPdf(file, { signal } = {}) {
  const body = new FormData();
  body.append('file', file);
  return request('/api/pdf/extract', { method: 'POST', body, timeoutMs: 330000, signal });
}
export function structurePdf({ importId, extractionText }, { signal } = {}) {
  return request('/api/pdf/structure', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ importId, extractionText }), timeoutMs: 330000, signal });
}
export function structureText({ inputMode, sourceText, importId }, { signal } = {}) {
  return request('/api/text/structure', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inputMode, sourceText, ...(importId ? { importId } : {}) }), timeoutMs: 330000, signal });
}
export function subscribeEvents(onChange, onReconnect = () => {}) {
  const source = new EventSource('/api/events');
  source.addEventListener('chapter.changed', (event) => {
    try { onChange(JSON.parse(event.data)); } catch { /* Ignore an incomplete event; GET remains the source of truth. */ }
  });
  source.addEventListener('open', onReconnect);
  return () => source.close();
}
