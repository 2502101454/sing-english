import Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export class StorageInitError extends Error {
  constructor(filePath, cause) {
    super(`Could not open the data file ${filePath}: ${cause.message}. See the reset instructions in docs/SETUP.md (f).`, { cause });
    this.name = 'StorageInitError';
  }
}

function backfillResultSources(db) {
  // Old versions did not store the source directly. Only recover it when the
  // last relevant log and the retained recording prove which result is saved.
  // A deleted recording or ambiguous historical data must leave a null source.
  const latestLog = db.prepare(`SELECT p.*, r.kind AS recording_kind,
    r.item_id AS recording_item_id, r.chapter_id AS recording_chapter_id,
    r.script_version, r.compare_status, r.transcribe_status
    FROM practice_log p LEFT JOIN recordings r ON r.id=p.recording_id
    WHERE p.chapter_id=? AND
      (p.type='chapter' OR (p.type='item' AND p.item_seq=? AND p.item_text=?))
    ORDER BY p.id DESC LIMIT 1`);
  const chapterResult = db.prepare('SELECT * FROM comparison_results WHERE recording_id=?');
  const setSource = db.prepare('UPDATE sentence_items SET result_recording_id=? WHERE id=?');
  for (const item of db.prepare(`SELECT s.*, c.script_version AS current_script_version
    FROM sentence_items s JOIN chapters c ON c.id=s.chapter_id
    WHERE s.compared_at IS NOT NULL`).all()) {
    const log = latestLog.get(item.chapter_id, item.seq, item.display_text);
    if (!log || log.created_at !== item.compared_at || !log.recording_kind
      || log.recording_chapter_id !== item.chapter_id || log.script_version !== item.current_script_version
      || log.compare_status !== 'compared' || log.transcribe_status !== 'done') continue;
    if (log.type === 'item' && log.recording_kind === 'item' && log.recording_item_id === item.id
      && log.item_passed === item.passed && log.item_score === item.score
      && log.unmatched_words === item.unmatched_words) {
      setSource.run(log.recording_id, item.id);
    } else if (log.type === 'chapter' && log.recording_kind === 'chapter') {
      const comparison = chapterResult.get(log.recording_id);
      if (!comparison || comparison.created_at !== item.compared_at) continue;
      try {
        const result = JSON.parse(comparison.items_json).find(result => result.itemId === item.id);
        if (result && Boolean(result.passed) === Boolean(item.passed) && result.score === item.score
          && JSON.stringify(result.unmatchedWords) === item.unmatched_words
          && JSON.stringify(result.recognizedWords) === item.recognized_words) {
          setSource.run(log.recording_id, item.id);
        }
      } catch {
        // Preserve malformed legacy snapshots without inventing a source.
      }
    }
  }
}

/** Open the existing database without replacing or deleting it. */
export function openDatabase(dataDir) {
  const filePath = path.join(dataDir, 'trainer.sqlite');
  let db;
  try {
    mkdirSync(path.join(dataDir, 'recordings'), { recursive: true });
    db = new Database(filePath);
    const integrity = db.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error('The SQLite integrity check failed.');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    let version = db.pragma('user_version', { simple: true });
    if (version > 5) throw new Error('This database was created by a newer version of the application.');
    if (version === 0) {
      const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
      db.transaction(() => {
        db.exec(schema);
        db.pragma('user_version = 5');
      })();
      version = 5;
    } else if (version === 1) {
      // Keep every existing sentence, id and recording intact. Re-grouping an
      // existing chapter requires an explicit content edit by the user.
      db.transaction(() => {
        db.exec(`
          ALTER TABLE chapters ADD COLUMN input_mode TEXT NOT NULL DEFAULT 'legacy'
            CHECK (input_mode IN ('custom','pdf','legacy'));
          ALTER TABLE sentence_items ADD COLUMN speaker TEXT NOT NULL DEFAULT '';
          ALTER TABLE sentence_items ADD COLUMN source_time TEXT NOT NULL DEFAULT '';
          ALTER TABLE sentence_items ADD COLUMN compared_at TEXT;
          ALTER TABLE practice_log ADD COLUMN item_speaker TEXT;
          ALTER TABLE practice_log ADD COLUMN item_timestamp TEXT;
          UPDATE sentence_items SET compared_at = COALESCE(
            (SELECT MAX(p.created_at) FROM practice_log p
              WHERE p.chapter_id=sentence_items.chapter_id AND p.type='item'
                AND p.item_seq=sentence_items.seq AND p.item_text=sentence_items.display_text),
            (SELECT cr.created_at FROM comparison_results cr
              WHERE cr.chapter_id=sentence_items.chapter_id),
            updated_at
          ) WHERE passed=1 OR score>0
            OR EXISTS (SELECT 1 FROM comparison_results cr
              WHERE cr.chapter_id=sentence_items.chapter_id)
            OR EXISTS (SELECT 1 FROM practice_log p
              WHERE p.chapter_id=sentence_items.chapter_id AND p.type='item'
                AND p.item_seq=sentence_items.seq AND p.item_text=sentence_items.display_text);
        `);
        db.pragma('user_version = 2');
      })();
      version = 2;
    }
    if (version === 2) {
      // SQLite cannot expand the existing kind CHECK in place. Rebuild only
      // the recordings table with foreign keys disabled, keeping referenced
      // ids, transcripts, comparison rows and log links exactly as they were.
      const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
      const recordingSchema = schema.match(/CREATE TABLE IF NOT EXISTS recordings \([\s\S]*?\n\);/u)?.[0];
      if (!recordingSchema) throw new Error('The recording schema is missing.');
      const previousSequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='recordings'").get()?.seq ?? 0;
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          db.exec(recordingSchema.replace('CREATE TABLE IF NOT EXISTS recordings', 'CREATE TABLE recordings_v3'));
          const columns = `id, chapter_id, item_id, kind, file_name, mime_type, duration_ms, size_bytes,
            script_version, transcript, transcribe_status, transcribe_error, compare_status, created_at, transcribed_at`;
          db.exec(`INSERT INTO recordings_v3 (${columns}) SELECT ${columns} FROM recordings;
            DROP TABLE recordings;
            ALTER TABLE recordings_v3 RENAME TO recordings;
            ALTER TABLE practice_log ADD COLUMN practice_mode TEXT NOT NULL DEFAULT 'single'
              CHECK (practice_mode IN ('single','batch'));
            ALTER TABLE sentence_items ADD COLUMN result_recording_id
              INTEGER REFERENCES recordings(id) ON DELETE SET NULL;
          `);
          // Recreate recording indexes and add the new relation without
          // replacing any of the chapter, task, comparison or history tables.
          db.exec(schema);
          db.prepare("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name='recordings'").run(previousSequence);
          backfillResultSources(db);
          if (db.pragma('foreign_key_check').length) throw new Error('The migrated database contains invalid references.');
          db.pragma('user_version = 3');
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
      version = 3;
    }
    if (version === 3) {
      // Earlier chapters never retained the reviewed PDF source. Leave their
      // snapshot null rather than presenting reconstructed tasks as the source.
      db.transaction(() => {
        db.exec('ALTER TABLE chapters ADD COLUMN pdf_source_text TEXT');
        db.pragma('user_version = 4');
      })();
      version = 4;
    }
    if (version === 4) {
      const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
      const recordingSchema = schema.match(/CREATE TABLE IF NOT EXISTS recordings \([\s\S]*?\n\);/u)?.[0];
      if (!recordingSchema) throw new Error('The recording schema is missing.');
      const previousSequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='recordings'").get()?.seq ?? 0;
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          // The preference is off for new and earlier chapters. Expanding the
          // status CHECK requires a table rebuild; retain all recording data,
          // task/result references and the allocation sequence unchanged.
          db.exec(`ALTER TABLE chapters ADD COLUMN auto_transcribe INTEGER NOT NULL DEFAULT 0
            CHECK (auto_transcribe IN (0,1));`);
          db.exec(recordingSchema.replace('CREATE TABLE IF NOT EXISTS recordings', 'CREATE TABLE recordings_v5'));
          const columns = `id, chapter_id, item_id, kind, selected_item_ids, selection_snapshot, comparison_json,
            file_name, mime_type, duration_ms, size_bytes, script_version, transcript, transcribe_status,
            transcribe_error, compare_status, created_at, transcribed_at`;
          db.exec(`INSERT INTO recordings_v5 (${columns}) SELECT ${columns} FROM recordings;
            DROP TABLE recordings;
            ALTER TABLE recordings_v5 RENAME TO recordings;`);
          db.exec(schema);
          db.prepare(`INSERT INTO sqlite_sequence (name, seq)
            SELECT 'recordings', ? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='recordings')`)
            .run(previousSequence);
          db.prepare("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name='recordings'").run(previousSequence);
          if (db.pragma('foreign_key_check').length) throw new Error('The migrated database contains invalid references.');
          db.pragma('user_version = 5');
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
    return db;
  } catch (error) {
    if (db?.open) db.close();
    throw new StorageInitError(filePath, error);
  }
}
