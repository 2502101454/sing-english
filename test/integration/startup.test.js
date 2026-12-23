import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { startServer } from '../../src/server.js';
import Database from 'better-sqlite3';

test('startup initializes, restarts without data loss, binds only loopback, and rejects occupied port', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-start-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const messages = [];
  let runtime = await startServer({ env: {}, dataDir, port: 0, logger: { log: message => messages.push(message) } });
  t.after(async () => {
    if (runtime?.server.listening) {
      runtime.app.locals.services.close();
      runtime.server.closeAllConnections();
      await new Promise(resolve => runtime.server.close(resolve));
      if (runtime.db.open) runtime.db.close();
    }
  });
  assert.equal(runtime.server.address().address, '127.0.0.1');
  assert.ok(messages.some(message => message.includes('OPENAI_API_KEY')));
  assert.ok(messages.some(message => /http:\/\/127\.0\.0\.1:\d+/.test(message)));
  runtime.app.locals.services.chapters.create({ title: 'Persist', script: 'Keep me.' });
  const port = runtime.server.address().port;
  runtime.db.prepare("UPDATE chapters SET brief_status='generating'").run();
  const liveTemporaryFile = path.join(dataDir, 'recordings', '.tmp-live');
  await writeFile(liveTemporaryFile, 'in-progress write');
  await assert.rejects(startServer({ env: { PORT: String(port) }, dataDir, logger: { log() {} } }), /PORT/);
  assert.equal(runtime.db.prepare('SELECT brief_status FROM chapters').get().brief_status, 'generating');
  assert.equal(await readFile(liveTemporaryFile, 'utf8'), 'in-progress write');
  await assert.rejects(startServer({ env: { PORT: String(port) }, dataDir: `${dataDir}/other`, logger: { log() {} } }), /PORT/);
  runtime.app.locals.services.close();
  runtime.server.closeAllConnections();
  await new Promise(resolve => runtime.server.close(resolve));
  runtime.db.close();
  runtime = await startServer({ env: {}, dataDir, port: 0, logger: { log() {} } });
  assert.equal(runtime.app.locals.services.chapters.list()[0].title, 'Persist');
  runtime.app.locals.services.close();
  runtime.server.closeAllConnections();
  await new Promise(resolve => runtime.server.close(resolve));
  runtime.db.close();
});

test('corrupt database is preserved and invalid settings fail before data initialization', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-invalid-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const corruptPath = path.join(dataDir, 'trainer.sqlite');
  const bytes = Buffer.from('This is not a SQLite database.');
  await writeFile(corruptPath, bytes);
  await assert.rejects(startServer({ env: {}, dataDir, port: 0, logger: { log() {} } }), /SETUP.md/);
  assert.deepEqual(await readFile(corruptPath), bytes);
  await assert.rejects(startServer({ env: { PORT: 'invalid' }, dataDir }), /PORT/);
});

test('actual CLI rejects invalid PORT with a nonzero exit and never prints its API key', async () => {
  const fakeKey = 'sk-no-real-secret-startup';
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: new URL('../../', import.meta.url),
      env: { ...process.env, OPENAI_API_KEY: fakeKey, PORT: 'bad-port' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('exit', code => resolve({ code, output }));
  });
  assert.equal(result.code, 1);
  assert.match(result.output, /PORT/);
  assert.equal(result.output.includes(fakeKey), false);
});

test('version 1 migration preserves existing sentence ids, zero-score comparisons, recordings and history', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-migration-'));
  await mkdir(path.join(dataDir, 'recordings'));
  const legacy = new Database(path.join(dataDir, 'trainer.sqlite'));
  // This is a populated database in the shape shipped before paragraph tasks.
  legacy.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, script TEXT NOT NULL,
      script_version INTEGER NOT NULL DEFAULT 1,
      brief_summary TEXT NOT NULL DEFAULT '', brief_keywords TEXT NOT NULL DEFAULT '[]',
      brief_status TEXT NOT NULL DEFAULT 'idle', brief_error TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE sentence_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL, display_text TEXT NOT NULL, compare_text TEXT NOT NULL,
      passed INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0,
      unmatched_words TEXT NOT NULL DEFAULT '[]', recognized_words TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL, UNIQUE(chapter_id, seq)
    );
    CREATE TABLE recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      item_id INTEGER REFERENCES sentence_items(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, file_name TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL,
      duration_ms INTEGER NOT NULL, size_bytes INTEGER NOT NULL, script_version INTEGER NOT NULL,
      transcript TEXT, transcribe_status TEXT NOT NULL, transcribe_error TEXT,
      compare_status TEXT NOT NULL DEFAULT 'none', created_at TEXT NOT NULL, transcribed_at TEXT
    );
    CREATE TABLE comparison_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL UNIQUE REFERENCES chapters(id) ON DELETE CASCADE,
      recording_id INTEGER NOT NULL UNIQUE REFERENCES recordings(id) ON DELETE CASCADE,
      chapter_score INTEGER NOT NULL, passed_count INTEGER NOT NULL, total_count INTEGER NOT NULL,
      items_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE practice_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      type TEXT NOT NULL, created_at TEXT NOT NULL,
      recording_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
      chapter_score INTEGER, passed_count INTEGER, total_count INTEGER, failed_item_seqs TEXT,
      item_seq INTEGER, item_text TEXT, item_passed INTEGER, item_score INTEGER, unmatched_words TEXT
    );
    INSERT INTO chapters VALUES
      (7, 'Existing practice', 'Host: Hello world. How are you?', 2,
        'A saved topic.', '["Host"]', 'done', NULL, '2026-11-19T01:00:00Z', '2026-11-19T02:00:00Z');
    INSERT INTO sentence_items VALUES
      (11, 7, 1, 'Host: Hello world.', 'Hello world.', 0, 0, '["hello","world"]', '[]', '2026-11-19T02:00:00Z'),
      (12, 7, 2, 'How are you?', 'How are you?', 0, 0, '["how","are","you"]', '[]', '2026-11-19T02:00:00Z');
    INSERT INTO recordings VALUES
      (21, 7, NULL, 'chapter', 'r_legacy.webm', 'audio/webm', 2000, 12, 2,
        'Different words.', 'done', NULL, 'compared', '2026-11-19T02:00:00Z', '2026-11-19T02:00:01Z'),
      (22, 7, 11, 'item', 'r_legacy_item.webm', 'audio/webm', 2000, 12, 2,
        'Different words.', 'done', NULL, 'compared', '2026-11-19T02:01:00Z', '2026-11-19T02:01:01Z');
    INSERT INTO comparison_results VALUES
      (31, 7, 21, 0, 0, 2, '[]', '2026-11-19T02:00:01Z');
    INSERT INTO practice_log VALUES
      (41, 7, 'chapter', '2026-11-19T02:00:01Z', 21, 0, 0, 2, '[1,2]', NULL, NULL, NULL, NULL, NULL),
      (42, 7, 'item', '2026-11-19T02:01:01Z', 22, NULL, NULL, NULL, NULL, 1,
        'Host: Hello world.', 0, 0, '["hello","world"]');
    PRAGMA user_version = 1;
  `);
  legacy.close();
  await writeFile(path.join(dataDir, 'recordings', 'r_legacy.webm'), 'legacy audio');
  await writeFile(path.join(dataDir, 'recordings', 'r_legacy_item.webm'), 'legacy audio');
  let runtime;
  t.after(async () => {
    if (runtime?.server.listening) {
      runtime.app.locals.services.close();
      runtime.server.closeAllConnections();
      await new Promise(resolve => runtime.server.close(resolve));
      runtime.db.close();
    }
    await rm(dataDir, { recursive: true, force: true });
  });
  runtime = await startServer({ env: {}, dataDir, port: 0, logger: { log() {} } });
  assert.equal(runtime.db.pragma('user_version', { simple: true }), 5);
  const services = runtime.app.locals.services;
  const migrated = services.chapters.get(7);
  assert.equal(migrated.chapter.inputMode, 'legacy');
  assert.equal(migrated.chapter.scriptVersion, 2);
  assert.equal(migrated.chapter.briefSummary, 'A saved topic.');
  assert.deepEqual(migrated.items.map(item => item.id), [11, 12]);
  assert.equal(migrated.items[0].displayText, 'Host: Hello world.');
  assert.equal(migrated.items[0].compareText, 'Hello world.');
  assert.equal(migrated.items[0].recording.id, 22);
  assert.equal(migrated.chapterRecording.id, 21);
  assert.equal(migrated.items[0].comparedAt, '2026-11-19T02:01:01Z');
  assert.deepEqual(migrated.items[0].resultSource, { recordingId: 22, kind: 'item' });
  assert.equal(migrated.items[1].comparedAt, '2026-11-19T02:00:01Z');
  assert.equal(migrated.items[1].resultSource, null, 'incomplete legacy chapter snapshots cannot prove a result source');
  assert.deepEqual(migrated.progress, { totalCount: 2, practicedCount: 2, passedCount: 0 });
  assert.equal(migrated.practiceLog[0].itemText, 'Host: Hello world.');
  assert.equal(migrated.practiceLog[0].itemSpeaker, '');
  assert.equal(migrated.practiceLog[0].itemTimestamp, '');
  assert.equal((await readFile(services.recordings.audioPath(21).filePath)).toString(), 'legacy audio');
  assert.equal((await readFile(services.recordings.audioPath(22).filePath)).toString(), 'legacy audio');
  const renamed = await services.chapters.update(7, { title: 'Existing practice renamed' });
  assert.equal(renamed.chapter.inputMode, 'legacy');
  assert.deepEqual(renamed.items.map(item => item.id), [11, 12]);
  const edited = await services.chapters.update(7, { script: 'A full paragraph. It keeps its sentences together.' });
  assert.equal(edited.chapter.inputMode, 'custom');
  assert.equal(edited.items.length, 1);
  assert.equal(edited.items[0].compareText, 'A full paragraph. It keeps its sentences together.');
  assert.equal(edited.chapterRecording.id, 21);
  assert.equal(edited.chapterRecording.compareStatus, 'stale');
  assert.equal(edited.practiceLog.length, 2);
  assert.equal(edited.practiceLog[0].itemText, 'Host: Hello world.');
  assert.equal(edited.practiceLog[0].recordingId, null);
});
