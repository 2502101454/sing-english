import Database from 'better-sqlite3';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, listRegularFiles, MANIFEST_NAME, portablePath, PORTABLE_FORMAT, PORTABLE_FORMAT_VERSION } from './portable-files.js';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Check a transferred bundle before editing its settings or starting it. */
export async function verifyPortable(directory = DEFAULT_ROOT, {
  allowUnsealedImage = false, unsealedImageArchive = 'finch-image.tar',
} = {}) {
  if (allowUnsealedImage && unsealedImageArchive !== 'finch-image.tar') {
    throw new Error('The unsealed image archive name is not supported.');
  }
  const root = await realpath(path.resolve(directory));
  const manifestPath = path.join(root, MANIFEST_NAME);
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) throw new Error('The portable manifest must be a regular file.');
  let manifest;
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); }
  catch { throw new Error('The portable manifest could not be read as JSON.'); }
  if (manifest?.format !== PORTABLE_FORMAT || manifest?.formatVersion !== PORTABLE_FORMAT_VERSION
    || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    throw new Error('This is not a supported Sing English portable directory.');
  }
  const expectedFiles = Object.keys(manifest.files).sort();
  for (const relative of expectedFiles) portablePath(root, relative);
  if (!expectedFiles.includes('data/trainer.sqlite') || !expectedFiles.includes('package.json')
    || !expectedFiles.includes('.env')) throw new Error('The manifest is missing required application files.');
  // Runtime dependencies are rebuilt on the destination OS/architecture.
  const actualFiles = (await listRegularFiles(root, '', { ignoreTopLevel: ['node_modules', '.git'] }))
    .filter(relative => relative !== MANIFEST_NAME
      && !(allowUnsealedImage && relative === unsealedImageArchive && !manifest.files[relative]));
  if (actualFiles.length !== expectedFiles.length || actualFiles.some((relative, index) => relative !== expectedFiles[index])) {
    throw new Error('The portable directory contains missing or unexpected files. Verify it before the first startup or configuration edit.');
  }
  for (const relative of expectedFiles) {
    const expected = manifest.files[relative];
    if (!expected || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0 || !/^[a-f0-9]{64}$/u.test(expected.sha256 ?? '')) {
      throw new Error('The portable manifest contains an invalid checksum entry.');
    }
    const actual = await fingerprint(portablePath(root, relative));
    if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
      throw new Error(`Checksum mismatch: ${relative}. Verify before editing settings or starting the application.`);
    }
  }
  const db = new Database(path.join(root, 'data', 'trainer.sqlite'), { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The transferred database failed its integrity check.');
    if (db.pragma('foreign_key_check').length) throw new Error('The transferred database has broken references.');
    const database = {
      schemaVersion: db.pragma('user_version', { simple: true }),
      chapters: db.prepare('SELECT COUNT(*) AS count FROM chapters').get().count,
      tasks: db.prepare('SELECT COUNT(*) AS count FROM sentence_items').get().count,
      recordings: db.prepare('SELECT COUNT(*) AS count FROM recordings').get().count,
      practiceLogs: db.prepare('SELECT COUNT(*) AS count FROM practice_log').get().count,
    };
    if (Object.entries(database).some(([key, value]) => manifest.database?.[key] !== value)) {
      throw new Error('The database contents do not match the portable manifest counts or schema version.');
    }
    for (const row of db.prepare('SELECT file_name, size_bytes FROM recordings').all()) {
      const relative = `data/recordings/${row.file_name}`;
      portablePath(root, relative);
      if (!manifest.files[relative] || manifest.files[relative].bytes !== row.size_bytes) {
        throw new Error('A recording referenced by the database is missing from the portable manifest.');
      }
    }
  } finally { db.close(); }
  return { root, appVersion: manifest.appVersion, database: manifest.database, includesApiKey: manifest.includesApiKey, files: expectedFiles.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.some(arg => arg.startsWith('--'))) throw new Error('Usage: npm run portable:verify -- [portable-directory]');
    const result = await verifyPortable(args[0]);
    console.log(`Portable directory verified: ${result.files} files; database and recording references are intact.`);
    console.log('You can now configure the API key and start the application.');
  } catch (error) {
    console.error(`Portable verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
