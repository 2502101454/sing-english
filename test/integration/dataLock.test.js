import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { acquireDataLock } from '../../src/storage/dataLock.js';
import { startServer } from '../../src/server.js';

test('data directory lease blocks a second owner and releases immediately', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sing-lock-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = await acquireDataLock(directory);
  t.after(() => first.release());
  first.assertOwned();
  await assert.rejects(acquireDataLock(directory), { code: 'DATA_IN_USE' });
  await first.release();
  assert.throws(() => first.assertOwned(), /lock was lost/u);
  const second = await acquireDataLock(directory);
  second.assertOwned();
  await second.release();
  await second.release();
});

test('a different port cannot open or sweep a live data directory', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-server-lock-'));
  let runtime;
  const stop = async () => {
    if (!runtime) return;
    runtime.app.locals.services.close();
    runtime.server.closeAllConnections();
    await new Promise(resolve => runtime.server.close(resolve));
    if (runtime.db.open) runtime.db.close();
    runtime = null;
  };
  t.after(async () => { await stop(); await rm(dataDir, { recursive: true, force: true }); });
  runtime = await startServer({ env: {}, dataDir, port: 0, logger: { log() {} } });
  const temporaryFile = path.join(dataDir, 'recordings', '.tmp-writing');
  await writeFile(temporaryFile, 'do not sweep a running writer');
  await assert.rejects(startServer({ env: {}, dataDir, port: 0, logger: { log() {} } }), { code: 'DATA_IN_USE' });
  assert.equal(await readFile(temporaryFile, 'utf8'), 'do not sweep a running writer');
  await stop();
  const lease = await acquireDataLock(dataDir);
  await lease.release();
  runtime = await startServer({ env: {}, dataDir, port: 0, logger: { log() {} } });
  assert.equal(runtime.server.address().address, '127.0.0.1');
});
