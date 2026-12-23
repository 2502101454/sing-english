import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase, StorageInitError } from '../../src/db/database.js';
import { sweep } from '../../src/storage/sweep.js';

const previousSchema = async () => (await readFile(new URL('../../src/db/schema.sql', import.meta.url), 'utf8'))
  .replace('  auto_transcribe INTEGER NOT NULL DEFAULT 0 CHECK (auto_transcribe IN (0,1)),\n', '')
  .replace("('pending','transcribing','done','failed')", "('transcribing','done','failed')");
const ordered = rows => rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en-US'));

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-manual-migrate-'));
  await mkdir(path.join(dataDir, 'recordings'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const old = new Database(path.join(dataDir, 'trainer.sqlite'));
  old.exec(await previousSchema());
  old.pragma('foreign_keys=ON');
  old.exec(`
    INSERT INTO chapters (id,title,script,input_mode,pdf_source_text,created_at,updated_at)
      VALUES (7,'Existing PDF','A saved paragraph.','pdf','Original PDF text','2026-12-01','2026-12-02'),
        (8,'Existing custom','Another saved paragraph.','custom',NULL,'2026-12-01','2026-12-02');
    INSERT INTO sentence_items (id,chapter_id,seq,display_text,compare_text,speaker,source_time,updated_at)
      VALUES (11,7,1,'A saved paragraph.','A saved paragraph.','Host','00:00','2026-12-02'),
        (12,7,2,'Second saved paragraph.','Second saved paragraph.','Unknown Speaker','00:00','2026-12-02');
    INSERT INTO recordings
      (id,chapter_id,item_id,kind,file_name,mime_type,duration_ms,size_bytes,script_version,
       transcript,transcribe_status,compare_status,created_at)
      VALUES (21,7,NULL,'chapter','r_chapter.webm','audio/webm',2000,5,1,'A saved paragraph.','done','compared','2026-12-02'),
        (22,7,11,'item','r_item.webm','audio/webm',2000,5,1,'A saved paragraph.','done','compared','2026-12-02'),
        (23,7,NULL,'batch','r_batch.webm','audio/webm',2000,5,1,'A saved paragraph. Second saved paragraph.','done','compared','2026-12-02');
    INSERT INTO recording_tasks VALUES (23,11,0),(23,12,1);
    UPDATE recordings SET selected_item_ids='[11,12]',selection_snapshot='[{"id":11},{"id":12}]',
      comparison_json='{"score":100}' WHERE id=23;
    UPDATE sentence_items SET result_recording_id=23,compared_at='2026-12-02',passed=1,score=100 WHERE id=11;
    INSERT INTO comparison_results
      (id,chapter_id,recording_id,chapter_score,passed_count,total_count,items_json,created_at)
      VALUES (31,7,21,100,2,2,'[]','2026-12-02');
    INSERT INTO practice_log
      (id,chapter_id,type,practice_mode,created_at,recording_id,item_seq,item_text,item_speaker,item_timestamp,
       item_passed,item_score,unmatched_words)
      VALUES (41,7,'item','batch','2026-12-02',23,1,'A saved paragraph.','Host','00:00',1,100,'[]');
    UPDATE sqlite_sequence SET seq=900 WHERE name='recordings';
    PRAGMA user_version=4;
  `);
  for (const name of ['r_chapter.webm', 'r_item.webm', 'r_batch.webm']) {
    await writeFile(path.join(dataDir, 'recordings', name), 'audio');
  }
  return { dataDir, old };
}

test('v4 migration defaults all chapters to manual and preserves every old value, reference, index and recording sequence', async t => {
  const { dataDir, old } = await fixture(t);
  const tables = ['chapters', 'sentence_items', 'recordings', 'recording_tasks', 'comparison_results', 'practice_log', 'sqlite_sequence'];
  const before = Object.fromEntries(tables.map(name => [name, ordered(old.prepare(`SELECT * FROM ${name}`).all())]));
  const indexes = old.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='recordings' ORDER BY name").all();
  old.close();
  let db = openDatabase(dataDir);
  try {
    assert.equal(db.pragma('user_version', { simple: true }), 5);
    for (const name of tables) {
      const rows = db.prepare(`SELECT * FROM ${name}`).all().map(row => {
        if (name !== 'chapters') return row;
        assert.equal(row.auto_transcribe, 0);
        const { auto_transcribe, ...previous } = row;
        return previous;
      });
      assert.deepEqual(ordered(rows), before[name], `${name} old values remain unchanged`);
    }
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='recordings' ORDER BY name").all(), indexes);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    assert.throws(() => db.prepare('UPDATE chapters SET auto_transcribe=2 WHERE id=7').run(), /CHECK/u);
    db.prepare("UPDATE recordings SET transcribe_status='pending',transcript=NULL,compare_status='none' WHERE id=23").run();
    db.close();
    db = openDatabase(dataDir);
    await sweep({ db, dataDir });
    assert.equal(db.prepare('SELECT transcribe_status FROM recordings WHERE id=23').get().transcribe_status, 'pending');
    assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='recordings'").get().seq, 900);
    for (const name of ['r_chapter.webm', 'r_item.webm', 'r_batch.webm']) {
      assert.equal(await readFile(path.join(dataDir, 'recordings', name), 'utf8'), 'audio');
    }
    db.prepare('DELETE FROM recordings WHERE id=23').run();
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM recording_tasks').get().count, 0);
    assert.equal(db.prepare('SELECT result_recording_id FROM sentence_items WHERE id=11').get().result_recording_id, null);
    assert.equal(db.prepare('SELECT recording_id FROM practice_log WHERE id=41').get().recording_id, null);
    assert.equal(db.prepare('SELECT recording_id FROM comparison_results WHERE id=31').get().recording_id, 21);
  } finally { if (db.open) db.close(); }
});

test('v4 migration retains the recording high-water mark when no recording rows remain', async t => {
  const { dataDir, old } = await fixture(t);
  old.exec('DELETE FROM recordings;');
  assert.equal(old.prepare("SELECT seq FROM sqlite_sequence WHERE name='recordings'").get().seq, 900);
  old.close();
  const db = openDatabase(dataDir);
  try {
    assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='recordings'").get().seq, 900);
    const inserted = db.prepare(`INSERT INTO recordings
      (chapter_id,item_id,kind,file_name,mime_type,duration_ms,size_bytes,script_version,transcribe_status,created_at)
      VALUES (7,11,'item','r_new.webm','audio/webm',2000,5,1,'pending','2026-12-13')`).run();
    assert.ok(inserted.lastInsertRowid > 900);
  } finally { db.close(); }
});

test('a failed v4 migration rolls back the preference column, status-table replacement and schema version', async t => {
  const { dataDir, old } = await fixture(t);
  old.pragma('foreign_keys=OFF');
  old.prepare('UPDATE sentence_items SET result_recording_id=99999 WHERE id=11').run();
  const recordings = old.prepare('SELECT * FROM recordings ORDER BY id').all();
  old.close();
  assert.throws(() => openDatabase(dataDir), StorageInitError);
  const unchanged = new Database(path.join(dataDir, 'trainer.sqlite'));
  try {
    assert.equal(unchanged.pragma('user_version', { simple: true }), 4);
    assert.equal(unchanged.pragma('table_info(chapters)').some(column => column.name === 'auto_transcribe'), false);
    assert.deepEqual(unchanged.prepare('SELECT * FROM recordings ORDER BY id').all(), recordings);
    assert.equal(unchanged.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name='recordings_v5'").get().count, 0);
  } finally { unchanged.close(); }
});
