import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeRecordingFile } from '../../src/storage/recordingsStore.js';

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-recording-sync-'));
  await mkdir(path.join(dataDir, 'recordings'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

function deniedDirectory(stage, error, onClose = () => {}) {
  return async () => {
    if (stage === 'open') throw error;
    return {
      async sync() { throw error; },
      async close() { onClose(); },
    };
  };
}

for (const stage of ['open', 'sync']) {
  test(`Windows directory ${stage} EPERM preserves the synced recording`, async t => {
    const dataDir = await fixture(t);
    const bytes = Buffer.from('Saved recording bytes');
    let closed = false;
    await writeRecordingFile(dataDir, 'r_test.webm', bytes, {
      platform: 'win32',
      openDirectory: deniedDirectory(stage, Object.assign(new Error('Directory flush denied'), { code: 'EPERM' }), () => { closed = true; }),
    });
    assert.deepEqual(await readFile(path.join(dataDir, 'recordings', 'r_test.webm')), bytes);
    assert.deepEqual(await readdir(path.join(dataDir, 'recordings')), ['r_test.webm']);
    assert.equal(closed, stage === 'sync');
  });
}

for (const [platform, code] of [['darwin', 'EPERM'], ['linux', 'EPERM'], ['win32', 'EIO']]) {
  for (const stage of ['open', 'sync']) {
    test(`${platform} directory ${stage} ${code} rolls back the recording`, async t => {
      const dataDir = await fixture(t);
      const error = Object.assign(new Error('Directory operation failed'), { code });
      let closed = false;
      await assert.rejects(writeRecordingFile(dataDir, 'r_test.webm', Buffer.from('Audio'), {
        platform,
        openDirectory: deniedDirectory(stage, error, () => { closed = true; }),
      }), candidate => candidate === error);
      assert.deepEqual(await readdir(path.join(dataDir, 'recordings')), []);
      assert.equal(closed, stage === 'sync');
    });
  }
}

test('a directory close failure still rolls back a Windows recording', async t => {
  const dataDir = await fixture(t);
  const closeError = Object.assign(new Error('Directory close failed'), { code: 'EIO' });
  await assert.rejects(writeRecordingFile(dataDir, 'r_test.webm', Buffer.from('Audio'), {
    platform: 'win32',
    openDirectory: async () => ({
      async sync() { throw Object.assign(new Error('Directory flush denied'), { code: 'EPERM' }); },
      async close() { throw closeError; },
    }),
  }), candidate => candidate === closeError);
  assert.deepEqual(await readdir(path.join(dataDir, 'recordings')), []);
});
