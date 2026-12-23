import { deleteRecordingFile, listRecordingFiles } from './recordingsStore.js';

/** Repairs an interrupted previous run before HTTP requests can arrive. */
export async function sweep({ db, dataDir }) {
  const files = new Set(await listRecordingFiles(dataDir));
  const rows = db.prepare('SELECT id, file_name FROM recordings').all();
  const referenced = new Set(rows.map(row => row.file_name));
  let removedFiles = 0;
  for (const name of files) {
    if (!referenced.has(name)) {
      await deleteRecordingFile(dataDir, name);
      removedFiles++;
    }
  }
  let removedRows = 0;
  db.transaction(() => {
    for (const row of rows) {
      if (!files.has(row.file_name)) {
        db.prepare('DELETE FROM recordings WHERE id = ?').run(row.id);
        removedRows++;
      }
    }
    db.prepare("UPDATE recordings SET transcribe_status='failed', transcribe_error='other' WHERE transcribe_status='transcribing'").run();
    db.prepare("UPDATE chapters SET brief_status='failed', brief_error='other' WHERE brief_status='generating'").run();
  })();
  return { removedFiles, removedRows };
}
