import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder } from '../../public/recorder.js';
import { createPlayer } from '../../public/player.js';
class FakeMediaRecorder {
  static isTypeSupported(type) { return type === 'audio/webm'; }
  constructor(stream, options) { this.stream = stream; this.mimeType = options.mimeType; this.state = 'inactive'; }
  start(timeslice) { this.state = 'recording'; assert.equal(timeslice, 1000); }
  stop() {
    this.state = 'inactive';
    queueMicrotask(() => {
      this.ondataavailable({ data: new Blob(['sound']) });
      this.onstop();
    });
  }
}
function recorderDeps() {
  let elapsed = 0;
  const callbacks = new Map();
  const track = { stopped: false, stop() { this.stopped = true; } };
  const deps = {
    getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
    MediaRecorder: FakeMediaRecorder, now: () => elapsed,
    timers: {
      setInterval(fn) { callbacks.set('tick', fn); return 'tick'; },
      clearInterval(id) { callbacks.delete(id); },
      setTimeout(fn) { callbacks.set('limit', fn); return 'limit'; },
      clearTimeout(id) { callbacks.delete(id); },
    },
  };
  return { deps, track, callbacks, advance(ms) { elapsed += ms; } };
}
test('recorder collects a blob, measures time, and releases microphone tracks', async () => {
  const fixture = recorderDeps(), results = [], ticks = [];
  const recorder = createRecorder({ dependencies: fixture.deps, onStop: (result) => results.push(result), onTick: (ms) => ticks.push(ms) });
  await recorder.start();
  assert.equal(recorder.active, true);
  fixture.advance(2500); fixture.callbacks.get('tick')();
  const result = await recorder.stop();
  assert.equal(result.mimeType, 'audio/webm');
  assert.equal(await result.blob.text(), 'sound');
  assert.equal(result.durationMs, 2500);
  assert.equal(result.reason, 'manual');
  assert.equal(fixture.track.stopped, true);
  assert.equal(recorder.active, false);
  assert.deepEqual(ticks, [0, 2500]);
  assert.equal(results.length, 1);
  assert.equal(fixture.callbacks.size, 0);
});
test('denied microphone permission resets state and provides a useful error', async () => {
  const fixture = recorderDeps(), errors = [];
  fixture.deps.getUserMedia = async () => { const error = new Error('denied'); error.name = 'NotAllowedError'; throw error; };
  const recorder = createRecorder({ dependencies: fixture.deps, onError: (error) => errors.push(error) });
  await assert.rejects(recorder.start(), { name: 'NotAllowedError' });
  assert.equal(recorder.active, false);
  assert.match(errors[0].reason, /Allow microphone access/u);
});
test('stop during the microphone permission prompt ends capture as soon as permission resolves', async () => {
  const fixture = recorderDeps(), results = [];
  let grant;
  const originalMedia = fixture.deps.getUserMedia;
  fixture.deps.getUserMedia = () => new Promise((resolve) => { grant = () => originalMedia().then(resolve); });
  const recorder = createRecorder({ dependencies: fixture.deps, onStop: (result) => results.push(result) });
  const starting = recorder.start();
  await recorder.stop();
  grant();
  await starting;
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(results.length, 1);
  assert.equal(results[0].durationMs, 0);
  assert.equal(fixture.track.stopped, true);
});
test('duration limit and microphone interruption use the ordinary stop flow', async () => {
  const fixture = recorderDeps(), results = [];
  const recorder = createRecorder({ dependencies: fixture.deps, onStop: (result) => results.push(result) });
  await recorder.start(); fixture.advance(1800007.8); fixture.callbacks.get('limit')();
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(results[0].reason, 'max_duration');
  assert.equal(results[0].durationMs, 1800000);
  await recorder.start(); fixture.advance(2500); fixture.track.onended();
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(results[1].reason, 'interrupted');
  assert.equal(fixture.track.stopped, true);
});
class FakeAudio extends EventTarget {
  paused = true; currentTime = 0; duration = 10; src = '';
  async play() { this.paused = false; this.dispatchEvent(new Event('play')); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}
test('one shared player switches recordings, pauses, resumes, and resets on end', async () => {
  const audio = new FakeAudio(), changes = [];
  const player = createPlayer({ audio, onChange: (info) => changes.push(info) });
  await player.play({ id: 1, audioUrl: '/audio/1', durationMs: 10000 });
  audio.currentTime = 4;
  player.pause(); assert.equal(changes.at(-1).playing, false);
  await player.resume(); assert.equal(changes.at(-1).elapsedMs, 4000);
  await player.play({ id: 2, audioUrl: '/audio/2', durationMs: 10000 });
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.src, '/audio/2');
  assert.ok(changes.some((info) => info === null));
  audio.dispatchEvent(new Event('ended'));
  assert.equal(player.current, null);
  assert.equal(audio.currentTime, 0);
  assert.equal(changes.at(-1), null);
});
test('an audio error preserves recording data and releases the active player', async () => {
  const audio = new FakeAudio(), errors = [];
  const player = createPlayer({ audio, onError: (id, message) => errors.push({ id, message }) });
  const recording = { id: 1, audioUrl: '/audio/1', durationMs: 10000 };
  await player.play(recording);
  audio.dispatchEvent(new Event('error'));
  assert.equal(errors[0].id, 1);
  assert.match(errors[0].message, /cannot be played/u);
  assert.equal(player.current, null);
  assert.deepEqual(recording, { id: 1, audioUrl: '/audio/1', durationMs: 10000 });
});
