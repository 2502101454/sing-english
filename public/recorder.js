const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
export function createRecorder({ onTick = () => {}, onStop = () => {}, onError = () => {}, dependencies = {} } = {}) {
  const getMedia = dependencies.getUserMedia ?? ((constraints) => navigator.mediaDevices.getUserMedia(constraints));
  const Recorder = dependencies.MediaRecorder ?? globalThis.MediaRecorder;
  const now = dependencies.now ?? (() => performance.now());
  const timers = dependencies.timers ?? globalThis;
  let recorder, stream, startedAt, tickTimer, limitTimer, resultPromise, resolveResult;
  let chunks = [], stopping = false, starting = false, reason = 'manual', pendingStopReason = null;

  function cleanup() {
    timers.clearInterval(tickTimer);
    timers.clearTimeout(limitTimer);
    for (const track of stream?.getTracks() ?? []) { track.onended = null; track.stop(); }
    stream = null;
  }
  async function start() {
    if (starting || recorder?.state === 'recording') throw new Error('A recording is already in progress.');
    starting = true; pendingStopReason = null;
    try {
      stream = await getMedia({ audio: true });
      const mimeType = MIME_TYPES.find((type) => Recorder.isTypeSupported(type));
      recorder = mimeType ? new Recorder(stream, { mimeType }) : new Recorder(stream);
      chunks = []; stopping = false; reason = 'manual';
      resultPromise = new Promise((resolve) => { resolveResult = resolve; });
      recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
      recorder.onstop = () => {
        const durationMs = Math.min(30 * 60 * 1000, Math.max(0, Math.round(now() - startedAt)));
        const actualType = recorder.mimeType || mimeType || 'audio/webm';
        const result = { blob: new Blob(chunks, { type: actualType }), mimeType: actualType, durationMs, reason };
        cleanup(); recorder = null; resolveResult(result); onStop(result);
      };
      recorder.onerror = (event) => {
        onError({ reason: 'A microphone error interrupted the recording. The recorded portion has been kept.', error: event.error });
        stop('interrupted');
      };
      for (const track of stream.getAudioTracks()) track.onended = () => stop('interrupted');
      recorder.start(1000);
      startedAt = now();
      onTick(0);
      tickTimer = timers.setInterval(() => onTick(now() - startedAt), 1000);
      limitTimer = timers.setTimeout(() => stop('max_duration'), 30 * 60 * 1000);
      // getUserMedia cannot be aborted while a permission prompt is open.
      // Honor an earlier stop click immediately once capture becomes available.
      if (pendingStopReason) stop(pendingStopReason);
    } catch (error) {
      cleanup(); recorder = null;
      const message = error.name === 'NotAllowedError' ? 'Microphone access was denied. Allow microphone access in your browser, then try again.'
        : error.name === 'NotFoundError' ? 'No microphone was found. Connect a microphone and try again.'
        : 'Cannot access the microphone. Check your device and browser permissions, then try again.';
      onError({ reason: message, error });
      throw error;
    } finally { starting = false; }
  }
  function stop(stopReason = 'manual') {
    if (starting && !recorder) { pendingStopReason = stopReason; return Promise.resolve(null); }
    if (!recorder) return Promise.resolve(null);
    if (!stopping) {
      stopping = true; reason = stopReason;
      timers.clearInterval(tickTimer); timers.clearTimeout(limitTimer);
      if (recorder.state !== 'inactive') recorder.stop();
    }
    return resultPromise;
  }
  return { start, stop, get active() { return starting || recorder?.state === 'recording'; } };
}
