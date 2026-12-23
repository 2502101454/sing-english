export function createPlayer({ onChange = () => {}, onError = () => {}, audio = new Audio() } = {}) {
  let current = null;
  const notify = () => onChange(current ? { ...current, playing: !audio.paused, elapsedMs: (audio.currentTime || 0) * 1000, durationMs: (Number.isFinite(audio.duration) ? audio.duration * 1000 : current.durationMs) } : null);
  audio.addEventListener('timeupdate', notify);
  audio.addEventListener('loadedmetadata', notify);
  audio.addEventListener('pause', notify);
  audio.addEventListener('play', notify);
  audio.addEventListener('ended', () => stop());
  audio.addEventListener('error', () => {
    if (current) onError(current.id, 'This recording cannot be played. Check that the local audio file is available.');
    stop();
  });
  async function play(recording, label = 'My recording') {
    if (current?.id !== recording.id) {
      stop();
      current = { id: recording.id, label, durationMs: recording.durationMs };
      audio.src = recording.audioUrl;
      audio.currentTime = 0;
    }
    try { await audio.play(); notify(); return true; }
    catch {
      onError(recording.id, 'This recording cannot be played. Check that your browser supports this audio format.');
      stop();
      return false;
    }
  }
  function pause() { audio.pause(); notify(); }
  async function resume() {
    if (!current) return;
    try { await audio.play(); notify(); }
    catch { onError(current.id, 'This recording cannot be played. Select Play to try again.'); stop(); }
  }
  function stop() {
    audio.pause();
    audio.currentTime = 0;
    current = null;
    notify();
  }
  return { play, pause, resume, stop, get current() { return current; } };
}
