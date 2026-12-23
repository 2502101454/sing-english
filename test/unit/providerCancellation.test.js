import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings } from '../../src/config.js';
import { postProvider } from '../../src/providers/providerError.js';

const settings = loadSettings({ OPENAI_API_KEY: 'only-a-test-key' }).settings;

test('cancelled PDF work never starts another provider request', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(postProvider({
    settings, url: settings.chatUrl, signal: controller.signal,
    fetch: async () => { calls++; throw new Error('Unexpected request'); },
  }), error => error.category === 'network');
  assert.equal(calls, 0);
});

test('a request deadline aborts the active provider fetch', async () => {
  let interrupted = false;
  await assert.rejects(postProvider({
    settings, url: settings.chatUrl, timeoutMs: 10,
    fetch: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        interrupted = true;
        reject(new DOMException('Cancelled', 'AbortError'));
      }, { once: true });
    }),
  }), error => error.category === 'network');
  assert.equal(interrupted, true);
});

test('disconnecting the caller aborts its active provider request', async () => {
  const controller = new AbortController();
  let activeSignal;
  const pending = postProvider({
    settings, url: settings.chatUrl, signal: controller.signal,
    fetch: async (_url, { signal }) => {
      activeSignal = signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      });
    },
  });
  controller.abort();
  await assert.rejects(pending, error => error.category === 'network');
  assert.equal(activeSignal.aborted, true);
});
