import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/db/database.js';
import { testServer } from '../helpers/testServer.js';

const tasks = [{ text: 'A full paragraph. A second sentence.', speaker: 'Host', timestamp: '00:18' }];
const context = 'Topic: everyday social interactions.';
const sourceText = '\n  [00:18] Host: A full paragraph.\nA second sentence.  \n\n';

test('PDF creation retains the exact reviewed source independently of editable task content', async t => {
  const env = await testServer(t);
  const created = env.services.chapters.create({
    title: 'Original PDF', inputMode: 'pdf', sourceText, tasks, recognitionContext: context,
  });
  const id = created.chapter.id;
  assert.equal(created.chapter.pdfSourceText, sourceText);
  assert.equal(env.db.prepare('SELECT pdf_source_text FROM chapters WHERE id=?').get(id).pdf_source_text, sourceText);
  assert.notEqual(created.chapter.script, sourceText);
  const itemId = created.items[0].id;
  const renamed = await env.services.chapters.update(id, { title: 'Renamed PDF', sourceText: 'An attempted overwrite.' });
  assert.equal(renamed.chapter.pdfSourceText, sourceText);
  assert.equal(renamed.items[0].id, itemId);
  const edited = await env.services.chapters.update(id, {
    tasks: [{ ...tasks[0], text: 'Edited practice text. Several sentences remain together.' }],
    pdfSourceText: 'Another attempted overwrite.',
  });
  assert.equal(edited.chapter.pdfSourceText, sourceText);
  assert.equal(edited.items[0].text, 'Edited practice text. Several sentences remain together.');
  assert.equal(env.services.chapters.get(id).chapter.pdfSourceText, sourceText);
});

test('source snapshots support the extractionText alias, validate supplied PDF text, and stay absent for other chapters', async t => {
  const env = await testServer(t);
  const create = payload => env.services.chapters.create({
    title: 'PDF source', inputMode: 'pdf', tasks, recognitionContext: context, ...payload,
  });
  assert.equal(create({ extractionText: sourceText }).chapter.pdfSourceText, sourceText);
  assert.equal(create({}).chapter.pdfSourceText, null, 'earlier internal imports cannot invent a source snapshot');
  for (const invalid of ['', ' \n ', null, 42, 'x'.repeat(50001)]) {
    assert.throws(() => create({ sourceText: invalid }), error =>
      error.status === 400 && error.code === 'VALIDATION_ERROR' && error.field === 'sourceText');
  }
  assert.throws(() => create({ sourceText, extractionText: 'Different source.' }), error =>
    error.status === 400 && error.field === 'sourceText');
  assert.equal(env.services.chapters.list().length, 2, 'invalid sources cannot partially create chapters');
  const custom = env.services.chapters.create({
    title: 'Custom', inputMode: 'custom', sourceText, script: 'My own paragraph.', recognitionContext: context,
  });
  assert.equal(custom.chapter.pdfSourceText, null);
  assert.equal(env.db.prepare('SELECT pdf_source_text FROM chapters WHERE id=?').get(custom.chapter.id).pdf_source_text, null);
});

test('a populated v3 database gains a nullable source column without rewriting earlier data or recording files', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-pdf-source-migrate-'));
  await mkdir(path.join(dataDir, 'recordings'));
  let db;
  t.after(async () => {
    if (db?.open) db.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const old = new Database(path.join(dataDir, 'trainer.sqlite'));
  // Construct the actual previous schema without the new column. Its chapter
  // rows deliberately contain no recoverable original extraction snapshot.
  old.exec((await readFile(new URL('../../src/db/schema.sql', import.meta.url), 'utf8'))
    .replace('  pdf_source_text TEXT,\n', '')
    .replace('  auto_transcribe INTEGER NOT NULL DEFAULT 0 CHECK (auto_transcribe IN (0,1)),\n', '')
    .replace("('pending','transcribing','done','failed')", "('transcribing','done','failed')"));
  old.pragma('foreign_keys=ON');
  old.exec(`
    INSERT INTO chapters (id,title,script,input_mode,created_at,updated_at)
      VALUES (7,'Earlier PDF','[00:18] Host: Earlier saved paragraph.','pdf','2026-12-12','2026-12-12'),
        (8,'Earlier custom','My own text.','custom','2026-12-12','2026-12-12');
    INSERT INTO sentence_items (id,chapter_id,seq,display_text,compare_text,speaker,source_time,updated_at)
      VALUES (11,7,1,'Earlier saved paragraph.','Earlier saved paragraph.','Host','00:18','2026-12-12'),
        (12,8,1,'My own text.','My own text.','','','2026-12-12');
    INSERT INTO recordings
      (id,chapter_id,item_id,kind,file_name,mime_type,duration_ms,size_bytes,script_version,
       transcript,transcribe_status,compare_status,created_at)
      VALUES (21,7,NULL,'chapter','r_earlier.webm','audio/webm',1000,5,1,'Earlier saved paragraph.','done','compared','2026-12-12'),
        (22,7,11,'item','r_item.webm','audio/webm',1000,5,1,'Earlier saved paragraph.','done','compared','2026-12-12'),
        (23,7,NULL,'batch','r_batch.webm','audio/webm',1000,5,1,'Earlier saved paragraph.','done','compared','2026-12-12');
    INSERT INTO recording_tasks VALUES (23,11,0);
    UPDATE sentence_items SET result_recording_id=23,compared_at='2026-12-12',passed=1,score=100 WHERE id=11;
    INSERT INTO comparison_results
      (id,chapter_id,recording_id,chapter_score,passed_count,total_count,items_json,created_at)
      VALUES (31,7,21,100,1,1,'[]','2026-12-12');
    INSERT INTO practice_log
      (id,chapter_id,type,practice_mode,created_at,recording_id,item_seq,item_text,item_speaker,item_timestamp,
       item_passed,item_score,unmatched_words)
      VALUES (41,7,'item','batch','2026-12-12',23,1,'Earlier saved paragraph.','Host','00:18',1,100,'[]');
    UPDATE sqlite_sequence SET seq=90 WHERE name='recordings';
    PRAGMA user_version=3;
  `);
  const tables = ['chapters', 'sentence_items', 'recordings', 'recording_tasks', 'comparison_results', 'practice_log', 'sqlite_sequence'];
  const orderedRows = (name, rows) => name === 'sqlite_sequence' ? rows.sort((a, b) => a.name.localeCompare(b.name, 'en-US')) : rows;
  const before = Object.fromEntries(tables.map(name => [name, orderedRows(name, old.prepare(`SELECT * FROM ${name}`).all())]));
  old.close();
  for (const filename of ['r_earlier.webm', 'r_item.webm', 'r_batch.webm']) {
    await writeFile(path.join(dataDir, 'recordings', filename), 'audio');
  }
  db = openDatabase(dataDir);
  assert.equal(db.pragma('user_version', { simple: true }), 5);
  for (const name of tables) {
    const after = db.prepare(`SELECT * FROM ${name}`).all().map(row => {
      if (name === 'chapters') {
        assert.equal(row.pdf_source_text, null);
        assert.equal(row.auto_transcribe, 0);
        const { pdf_source_text, auto_transcribe, ...previousColumns } = row;
        return previousColumns;
      }
      return row;
    });
    assert.deepEqual(orderedRows(name, after), before[name], `${name} contents must be preserved`);
  }
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  for (const filename of ['r_earlier.webm', 'r_item.webm', 'r_batch.webm']) {
    assert.equal(await readFile(path.join(dataDir, 'recordings', filename), 'utf8'), 'audio');
  }
  db.prepare('UPDATE chapters SET pdf_source_text=? WHERE id=7').run(sourceText);
  db.close();
  db = openDatabase(dataDir);
  assert.equal(db.prepare('SELECT pdf_source_text FROM chapters WHERE id=7').get().pdf_source_text, sourceText);
  assert.equal(db.pragma('user_version', { simple: true }), 5);
});
