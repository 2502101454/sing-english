import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, cp, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/db/database.js';
import { acquireDataLock } from '../../src/storage/dataLock.js';
import { sweep } from '../../src/storage/sweep.js';
import { exportPortable } from '../../scripts/export-portable.js';
import { verifyPortable } from '../../scripts/verify-portable.js';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const fakeKey = 'sk-portable-fixture-only-never-a-real-key';

async function fixture(t, { database = true } = {}) {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'sing-portable-'));
  const projectRoot = path.join(parent, 'source');
  await mkdir(projectRoot);
  t.after(() => rm(parent, { recursive: true, force: true }));
  for (const folder of ['src', 'public', 'scripts', 'docs', 'data/recordings', 'node_modules', '.git', '.idea']) {
    await mkdir(path.join(projectRoot, folder), { recursive: true });
  }
  await writeFile(path.join(projectRoot, 'package.json'), '{"name":"sing-english","version":"0.3.0","type":"module"}');
  await writeFile(path.join(projectRoot, 'package-lock.json'), '{"lockfileVersion":3}');
  for (const name of ['Dockerfile', '.dockerignore', '.env.example', '.gitignore', 'README.md', 'AGENTS.md',
    'setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml']) {
    await cp(path.join(repository, name), path.join(projectRoot, name));
  }
  await writeFile(path.join(projectRoot, 'src', 'server.js'), 'export const fixture = true;\n');
  await writeFile(path.join(projectRoot, 'public', 'index.html'), '<html lang="en">Fixture</html>');
  await writeFile(path.join(projectRoot, 'scripts', 'fixture.js'), 'export const fixture = true;\n');
  await writeFile(path.join(projectRoot, 'docs', 'fixture.md'), '# Fixture\n');
  await writeFile(path.join(projectRoot, 'other-secret.txt'), fakeKey);
  await writeFile(path.join(projectRoot, 'node_modules', 'installed-native.binary'), 'Do not copy native modules.');
  await writeFile(path.join(projectRoot, '.git', 'private-state'), 'Do not copy git.');
  await writeFile(path.join(projectRoot, '.idea', 'private-state'), 'Do not copy IDE state.');
  await writeFile(path.join(projectRoot, '.env'), `OPENAI_API_KEY=${fakeKey}\nTRANSCRIBE_MODEL=fixture-model\nCHAT_URL=https://example.test/v1/chat/completions\nPORT=4321\nUNRELATED_SECRET=not-exported\n`);
  const bytes = Buffer.from('portable-recording-bytes');
  if (database) {
    const db = openDatabase(path.join(projectRoot, 'data'));
    db.exec(`
      INSERT INTO chapters (id,title,script,input_mode,created_at,updated_at)
        VALUES (7,'Keep this chapter','Read this paragraph. Another sentence.','custom','2026-12-12T01:00:00Z','2026-12-12T01:00:00Z');
      INSERT INTO sentence_items (id,chapter_id,seq,display_text,compare_text,speaker,source_time,updated_at)
        VALUES (11,7,1,'Read this paragraph. Another sentence.','Read this paragraph. Another sentence.','Host','00:18','2026-12-12T01:00:00Z');
    `);
    db.prepare(`INSERT INTO recordings
      (id,chapter_id,item_id,kind,file_name,mime_type,duration_ms,size_bytes,script_version,transcript,transcribe_status,compare_status,created_at)
      VALUES (21,7,11,'item','r_fixture.webm','audio/webm',2000,?,1,'Read this paragraph.','done','compared','2026-12-12T01:00:00Z')`).run(bytes.length);
    db.exec(`INSERT INTO practice_log
      (chapter_id,type,created_at,recording_id,item_seq,item_text,item_speaker,item_timestamp,item_passed,item_score,unmatched_words)
      VALUES (7,'item','2026-12-12T01:00:00Z',21,1,'Read this paragraph. Another sentence.','Host','00:18',0,50,'["another","sentence"]')`);
    db.close();
    await writeFile(path.join(projectRoot, 'data', 'recordings', 'r_fixture.webm'), bytes);
    await writeFile(path.join(projectRoot, 'data', 'recordings', 'orphan.webm'), 'Do not export orphan audio.');
    await mkdir(path.join(projectRoot, 'data', 'backups'));
    await writeFile(path.join(projectRoot, 'data', 'backups', 'old.sqlite'), 'Do not export old snapshots.');
  }
  return { parent, projectRoot, destination: path.join(parent, 'portable'), bytes };
}

test('portable export keeps SQLite, recordings and settings together without keys or native modules', async t => {
  const { projectRoot, destination, bytes } = await fixture(t);
  const pdfSource = '\n[00:18] Host: Read this paragraph.\nAnother sentence. \n';
  const sourceDb = new Database(path.join(projectRoot, 'data', 'trainer.sqlite'));
  sourceDb.prepare("UPDATE chapters SET input_mode='pdf',pdf_source_text=? WHERE id=7").run(pdfSource);
  sourceDb.close();
  const result = await exportPortable({ projectRoot, destination });
  assert.equal(result.manifest.database.schemaVersion, 5);
  assert.equal(result.manifest.includesApiKey, false);
  assert.equal(result.manifest.database.chapters, 1);
  assert.equal(result.manifest.database.tasks, 1);
  assert.equal(result.manifest.database.recordings, 1);
  assert.equal(result.manifest.database.practiceLogs, 1);
  for (const entry of ['setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml']) {
    assert.ok(result.manifest.files[entry], `The installation entry is included: ${entry}`);
  }
  const envText = await readFile(path.join(destination, '.env'), 'utf8');
  const env = dotenv.parse(envText);
  assert.equal(env.OPENAI_API_KEY, '');
  assert.equal(env.TRANSCRIBE_MODEL, 'fixture-model');
  assert.equal(env.PORT, '4321');
  assert.equal(envText.includes(fakeKey), false);
  assert.equal('UNRELATED_SECRET' in env, false);
  assert.deepEqual(await readFile(path.join(destination, 'data', 'recordings', 'r_fixture.webm')), bytes);
  assert.deepEqual(await readdir(path.join(destination, 'data', 'recordings')), ['r_fixture.webm']);
  for (const excluded of ['node_modules', '.git', '.idea', 'other-secret.txt', 'data/trainer.sqlite-wal', 'data/trainer.sqlite-shm', 'data/backups']) {
    assert.equal(excluded in result.manifest.files, false);
  }
  assert.ok(!Object.keys(result.manifest.files).some(file => file.includes('.lock')));
  const copied = new Database(path.join(destination, 'data', 'trainer.sqlite'), { readonly: true });
  assert.equal(copied.prepare('SELECT title FROM chapters WHERE id=7').get().title, 'Keep this chapter');
  assert.equal(copied.prepare('SELECT pdf_source_text FROM chapters WHERE id=7').get().pdf_source_text, pdfSource);
  assert.equal(copied.prepare('SELECT item_speaker FROM practice_log').get().item_speaker, 'Host');
  copied.close();
  const verified = await verifyPortable(destination);
  assert.equal(verified.database.recordings, 1);
  assert.equal(verified.includesApiKey, false);
  await mkdir(path.join(destination, 'node_modules'));
  await writeFile(path.join(destination, 'node_modules', 'rebuilt-native.binary'), 'Installed for the destination CPU.');
  assert.equal((await verifyPortable(destination)).files, verified.files);
});

test('portable export and restart preserve pending audio and the automatic transcription preference without sending it', async t => {
  const { projectRoot, destination, bytes } = await fixture(t);
  const source = new Database(path.join(projectRoot, 'data', 'trainer.sqlite'));
  source.exec(`UPDATE chapters SET auto_transcribe=1;
    UPDATE recordings SET transcribe_status='pending',transcript=NULL,compare_status='none';
    DELETE FROM practice_log;`);
  source.close();
  const exported = await exportPortable({ projectRoot, destination });
  assert.equal(exported.manifest.database.schemaVersion, 5);
  assert.equal((await verifyPortable(destination)).database.recordings, 1);
  const dataDir = path.join(destination, 'data');
  const restored = openDatabase(dataDir);
  try {
    await sweep({ db: restored, dataDir });
    const row = restored.prepare('SELECT * FROM recordings WHERE id=21').get();
    assert.equal(row.transcribe_status, 'pending');
    assert.equal(row.transcript, null);
    assert.equal(row.transcribe_error, null);
    assert.equal(row.compare_status, 'none');
    assert.equal(restored.prepare('SELECT auto_transcribe FROM chapters WHERE id=7').get().auto_transcribe, 1);
    assert.equal(restored.prepare('SELECT COUNT(*) AS count FROM practice_log').get().count, 0);
    assert.deepEqual(await readFile(path.join(dataDir, 'recordings', row.file_name)), bytes);
    assert.deepEqual(restored.pragma('foreign_key_check'), []);
  } finally { restored.close(); }
});

test('including the environment is opt-in and empty projects export an initialized database', async t => {
  const { projectRoot, destination } = await fixture(t, { database: false });
  const result = await exportPortable({ projectRoot, destination, includeEnv: true });
  assert.equal(result.manifest.includesApiKey, true);
  assert.equal(dotenv.parse(await readFile(path.join(destination, '.env'))).OPENAI_API_KEY, fakeKey);
  assert.equal(result.manifest.database.chapters, 0);
  assert.equal((await verifyPortable(destination)).database.tasks, 0);
});

test('verification checks database summary metadata as well as file checksums', async t => {
  const { projectRoot, destination } = await fixture(t);
  await exportPortable({ projectRoot, destination });
  const manifestPath = path.join(destination, 'portable-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.database.chapters += 1;
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyPortable(destination), /manifest counts/);
});

test('export refuses an active data lease, existing destinations, and a target inside the source', async t => {
  const { projectRoot, destination } = await fixture(t);
  const lease = await acquireDataLock(path.join(projectRoot, 'data'), { purpose: 'test' });
  try {
    await assert.rejects(exportPortable({ projectRoot, destination }), /already|running|use|locked|busy/i);
  } finally { await lease.release(); }
  await mkdir(destination);
  await writeFile(path.join(destination, 'keep.txt'), 'Keep this file.');
  await assert.rejects(exportPortable({ projectRoot, destination }), /already exists/);
  assert.equal(await readFile(path.join(destination, 'keep.txt'), 'utf8'), 'Keep this file.');
  await assert.rejects(exportPortable({ projectRoot, destination: path.join(projectRoot, 'nested-export') }), /outside/);
});

test('missing or unsafe recording files fail export without leaving a partial destination', async t => {
  const { projectRoot, destination, parent } = await fixture(t);
  await rm(path.join(projectRoot, 'data', 'recordings', 'r_fixture.webm'));
  await assert.rejects(exportPortable({ projectRoot, destination }), /recording.*missing/i);
  assert.equal((await readdir(parent)).includes('portable'), false);
  assert.equal((await readdir(parent)).some(name => name.startsWith('.sing-english-export-')), false);
  const db = new Database(path.join(projectRoot, 'data', 'trainer.sqlite'));
  db.prepare("UPDATE recordings SET file_name='../escape.webm'").run();
  db.close();
  await assert.rejects(exportPortable({ projectRoot, destination }), /unsafe recording/);
});

test('source symlinks are rejected and checksum verification catches corruption and path traversal', async t => {
  const { projectRoot, destination, parent } = await fixture(t);
  const outside = path.join(parent, 'outside.txt');
  await writeFile(outside, 'Outside file remains unchanged.');
  await symlink(outside, path.join(projectRoot, 'public', 'linked.txt'));
  await assert.rejects(exportPortable({ projectRoot, destination }), /Symbolic links/);
  await rm(path.join(projectRoot, 'public', 'linked.txt'));
  await exportPortable({ projectRoot, destination });
  const readme = path.join(destination, 'README.md');
  await writeFile(readme, 'Changed after transfer.');
  await assert.rejects(verifyPortable(destination), /Checksum mismatch/);
  const manifestPath = path.join(destination, 'portable-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.files['../outside.txt'] = { bytes: 0, sha256: '0'.repeat(64) };
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyPortable(destination), /unsafe file path/);
  assert.equal(await readFile(outside, 'utf8'), 'Outside file remains unchanged.');
});

test('container packaging publishes only loopback and never bakes local keys or data into the image', async () => {
  const dockerfile = await readFile(path.join(repository, 'Dockerfile'), 'utf8');
  const compose = await readFile(path.join(repository, 'finch-compose.yaml'), 'utf8');
  const ignore = await readFile(path.join(repository, '.dockerignore'), 'utf8');
  assert.match(dockerfile, /FROM node:24-bookworm-slim/u);
  assert.match(dockerfile, /npm ci --omit=dev/u);
  assert.match(dockerfile, /CMD \["node", "src\/container-server\.js"\]/u);
  assert.match(dockerfile, /^HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=6/mu);
  assert.match(dockerfile, /COPY \.kiro\/specs\/english-shadowing-trainer/u);
  assert.match(dockerfile, /COPY setup-finch\.sh sing-english-finch\.sh finch-compose\.yaml/u);
  assert.doesNotMatch(dockerfile, /COPY \. \./u);
  assert.doesNotMatch(dockerfile, /COPY .*\.env(?:\s|$)/mu);
  assert.match(compose, /127\.0\.0\.1:3000:3000/u);
  assert.match(compose, /read_only: true/u);
  assert.match(compose, /SING_ENGLISH_FINCH_USER:-0:0/u);
  assert.doesNotMatch(compose, /privileged:|network_mode:\s*host/u);
  for (const excluded of ['.env', 'data', 'exports', 'node_modules', '.git']) assert.ok(ignore.split('\n').includes(excluded));
  for (const excluded of ['*-image.tar', '*-environment.json', '.sing-english-*']) {
    assert.ok(ignore.split('\n').includes(excluded));
  }
  assert.ok(ignore.includes('!.kiro/specs/english-shadowing-trainer/**'));
});
