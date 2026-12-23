import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/db/database.js';
import { createServices } from '../../src/services/index.js';

test('a populated v2 database migrates without losing references and batch audio survives reopening', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-batch-migrate-'));
  await mkdir(path.join(dataDir, 'recordings'));
  let db;
  let services;
  t.after(async () => {
    services?.close();
    if (db?.open) db.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  // Explicit snapshot of the v2 tables, rather than creating a new-schema
  // database and merely changing its version number.
  const old = new Database(path.join(dataDir, 'trainer.sqlite'));
  old.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, script TEXT NOT NULL,
      input_mode TEXT NOT NULL DEFAULT 'custom', script_version INTEGER NOT NULL DEFAULT 1,
      brief_summary TEXT NOT NULL DEFAULT '', brief_keywords TEXT NOT NULL DEFAULT '[]',
      brief_status TEXT NOT NULL DEFAULT 'idle', brief_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE sentence_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL, display_text TEXT NOT NULL, compare_text TEXT NOT NULL,
      speaker TEXT NOT NULL DEFAULT '', source_time TEXT NOT NULL DEFAULT '', compared_at TEXT,
      passed INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0,
      unmatched_words TEXT NOT NULL DEFAULT '[]', recognized_words TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL, UNIQUE(chapter_id,seq)
    );
    CREATE TABLE recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      item_id INTEGER REFERENCES sentence_items(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('chapter','item')), file_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL, duration_ms INTEGER NOT NULL, size_bytes INTEGER NOT NULL,
      script_version INTEGER NOT NULL, transcript TEXT, transcribe_status TEXT NOT NULL,
      transcribe_error TEXT, compare_status TEXT NOT NULL DEFAULT 'none', created_at TEXT NOT NULL, transcribed_at TEXT,
      CHECK((kind='chapter' AND item_id IS NULL) OR (kind='item' AND item_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX ux_recordings_chapter ON recordings(chapter_id) WHERE kind='chapter';
    CREATE UNIQUE INDEX ux_recordings_item ON recordings(item_id) WHERE kind='item';
    CREATE TABLE comparison_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL UNIQUE REFERENCES chapters(id) ON DELETE CASCADE,
      recording_id INTEGER NOT NULL UNIQUE REFERENCES recordings(id) ON DELETE CASCADE,
      chapter_score INTEGER NOT NULL, passed_count INTEGER NOT NULL, total_count INTEGER NOT NULL,
      items_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE practice_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('chapter','item')), created_at TEXT NOT NULL,
      recording_id INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
      chapter_score INTEGER, passed_count INTEGER, total_count INTEGER, failed_item_seqs TEXT,
      item_seq INTEGER, item_text TEXT, item_speaker TEXT, item_timestamp TEXT,
      item_passed INTEGER, item_score INTEGER, unmatched_words TEXT
    );
    INSERT INTO chapters VALUES
      (7,'Existing paragraphs','First paragraph.\\n\\nSecond paragraph.','pdf',2,'An old topic.','[]','done',NULL,'2026-12-01','2026-12-02');
    INSERT INTO sentence_items VALUES
      (11,7,1,'First paragraph.','First paragraph.','Lindsay','00:18','2026-12-02',1,100,'[]','[]','2026-12-02'),
      (12,7,2,'Second paragraph.','Second paragraph.','Michelle','00:42','2026-12-02',0,0,'["second","paragraph"]','[]','2026-12-02');
    INSERT INTO recordings VALUES
      (21,7,NULL,'chapter','r_old_chapter.webm','audio/webm',2000,12,2,'Different words.','done',NULL,'compared','2026-12-02','2026-12-02'),
      (22,7,11,'item','r_old_single.webm','audio/webm',2000,12,2,'First paragraph.','done',NULL,'compared','2026-12-02','2026-12-02');
    INSERT INTO comparison_results VALUES (31,7,21,50,1,2,'[]','2026-12-02');
    INSERT INTO practice_log VALUES
      (41,7,'chapter','2026-12-02',21,50,1,2,'[2]',NULL,NULL,NULL,NULL,NULL,NULL,NULL),
      (42,7,'item','2026-12-02',22,NULL,NULL,NULL,NULL,1,'First paragraph.','Lindsay','00:18',1,100,'[]');
    UPDATE sqlite_sequence SET seq=90 WHERE name='recordings';
    PRAGMA user_version=2;
  `);
  old.prepare('UPDATE comparison_results SET items_json=? WHERE id=31').run(JSON.stringify([
    { itemId: 11, passed: true, score: 100, unmatchedWords: [], recognizedWords: [] },
    { itemId: 12, passed: false, score: 0, unmatchedWords: ['second', 'paragraph'], recognizedWords: [] },
  ]));
  // A current score without a matching retained result must not be attributed
  // to another available recording, even when a historical score is equal.
  old.exec(`
    INSERT INTO chapters VALUES
      (8,'Uncertain history','A saved result.','custom',1,'','[]','done',NULL,'2026-12-01','2026-12-02');
    INSERT INTO sentence_items VALUES
      (13,8,1,'A saved result.','A saved result.','','','2026-12-02',1,100,'[]','[]','2026-12-02'),
      (14,8,2,'A deleted result.','A deleted result.','','','2026-12-03',1,100,'[]','[]','2026-12-03');
    INSERT INTO recordings VALUES
      (23,8,13,'item','r_unmatched_single.webm','audio/webm',2000,12,1,'Wrong words.','done',NULL,'compared','2026-12-02','2026-12-02'),
      (24,8,14,'item','r_older_single.webm','audio/webm',2000,12,1,'A deleted result.','done',NULL,'compared','2026-12-02','2026-12-02');
    INSERT INTO practice_log VALUES
      (43,8,'item','2026-12-02',23,NULL,NULL,NULL,NULL,1,'A saved result.','','',0,0,'["saved","result"]'),
      (44,8,'item','2026-12-02',24,NULL,NULL,NULL,NULL,2,'A deleted result.','','',1,100,'[]'),
      (45,8,'item','2026-12-03',NULL,NULL,NULL,NULL,NULL,2,'A deleted result.','','',1,100,'[]');
    UPDATE sqlite_sequence SET seq=90 WHERE name='recordings';
  `);
  const previousRecordings = old.prepare('SELECT * FROM recordings ORDER BY id').all();
  old.close();
  await writeFile(path.join(dataDir, 'recordings', 'r_old_chapter.webm'), 'old chapter');
  await writeFile(path.join(dataDir, 'recordings', 'r_old_single.webm'), 'old single');
  const openServices = () => {
    db = openDatabase(dataDir);
    services = createServices({ db, dataDir, settings: { apiKeyConfigured: false }, providers: {}, events: new EventEmitter() });
  };
  openServices();
  assert.equal(db.pragma('user_version', { simple: true }), 5);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  const migratedRows = db.prepare('SELECT * FROM recordings ORDER BY id').all();
  for (let index = 0; index < previousRecordings.length; index++) {
    for (const [key, value] of Object.entries(previousRecordings[index])) assert.equal(migratedRows[index][key], value);
  }
  const before = services.chapters.get(7);
  assert.equal(before.chapter.inputMode, 'pdf');
  assert.deepEqual(before.items.map(item => item.id), [11, 12]);
  assert.equal(before.items[0].recording.id, 22);
  assert.deepEqual(before.items[0].resultSource, { recordingId: 22, kind: 'item' });
  assert.deepEqual(before.items[1].resultSource, { recordingId: 21, kind: 'chapter' });
  assert.ok(services.chapters.get(8).items.every(item => item.resultSource === null));
  assert.equal(before.chapterRecording.id, 21);
  assert.equal(before.comparison.chapterScore, 50);
  assert.equal(before.practiceLog.length, 2);
  assert.equal(before.practiceLog[0].practiceMode, 'single');
  const bytes = Buffer.from('new continuous recording');
  const saved = await services.recordings.save({
    chapterId: 7, kind: 'batch', itemIds: [12, 11], mimeType: 'audio/webm', durationMs: 3000, bytes,
  });
  assert.ok(saved.recording.id > 90, 'migration retains the AUTOINCREMENT high-water mark');
  const batchId = saved.recording.id;
  services.close(); db.close();
  openServices();
  const reopened = services.chapters.get(7);
  assert.equal(reopened.batchRecording.id, batchId);
  assert.deepEqual(reopened.batchRecording.itemIds, [11, 12]);
  assert.equal(reopened.batchRecording.items[0].timestamp, '00:18');
  assert.deepEqual(await readFile(services.recordings.audioPath(batchId).filePath), bytes);
  assert.equal(reopened.items[0].recording.id, 22);
  assert.deepEqual(reopened.items[0].resultSource, { recordingId: 22, kind: 'item' });
  assert.deepEqual(reopened.items[1].resultSource, { recordingId: 21, kind: 'chapter' });
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  db.prepare('DELETE FROM recordings WHERE id=?').run(batchId);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM recording_tasks').get().count, 0);
  assert.equal(db.prepare('SELECT recording_id FROM comparison_results').get().recording_id, 21);
  assert.equal(db.prepare('SELECT recording_id FROM practice_log WHERE id=42').get().recording_id, 22);
  db.prepare('DELETE FROM recordings WHERE id=22').run();
  const afterDelete = services.chapters.get(7);
  assert.equal(afterDelete.items[0].score, 100);
  assert.equal(afterDelete.items[0].resultSource, null);
  assert.deepEqual(afterDelete.items[1].resultSource, { recordingId: 21, kind: 'chapter' });
  assert.deepEqual(db.pragma('foreign_key_check'), []);
});
