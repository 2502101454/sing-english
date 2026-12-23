import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/db/database.js';
import { loadSettings } from '../../src/config.js';
import { createApp } from '../../src/http/app.js';

export async function testServer(t, { key = '', providers = {}, fetch, autoTranscribe = false } = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-http-'));
  const settings = loadSettings({ OPENAI_API_KEY: key }, { dataDir }).settings;
  const db = openDatabase(dataDir);
  const app = createApp({ settings, db, dataDir, providers, fetch });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    app.locals.services.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.locals.services.awaitIdle();
    db.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const request = async (route, options = {}) => {
    const response = await globalThis.fetch(baseUrl + route, options);
    let body = response.status === 204 ? null : await response.json();
    if (autoTranscribe && route === '/api/chapters' && options.method === 'POST' && response.status === 201) {
      // Legacy automatic-training scenarios opt in explicitly. Other tests
      // exercise the production default, which saves recordings locally.
      await app.locals.services.chapters.update(body.chapter.id, { autoTranscribe: true });
      body = app.locals.services.chapters.get(body.chapter.id);
    }
    return { response, body, status: response.status };
  };
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { dataDir, settings, db, app, services: app.locals.services, server, baseUrl, request, json };
}
