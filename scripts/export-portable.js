import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDatabase } from '../src/db/database.js';
import { acquireDataLock } from '../src/storage/dataLock.js';
import { ENV_VARS } from '../src/config.js';
import { fingerprint, listRegularFiles, MANIFEST_NAME, portablePath, PORTABLE_FORMAT, PORTABLE_FORMAT_VERSION } from './portable-files.js';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCES = [
  'src', 'public', 'scripts', 'package.json', 'package-lock.json',
  'Dockerfile', '.dockerignore', '.env.example', '.gitignore',
  'setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml',
  'README.md', 'README.zh-CN.md', 'AGENTS.md', 'docs', '.kiro/specs/english-shadowing-trainer',
];
const REQUIRED = new Set([
  'src', 'public', 'scripts', 'package.json', 'package-lock.json',
  'Dockerfile', '.dockerignore', '.env.example',
  'setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml',
]);

async function statIfPresent(filePath) {
  try { return await lstat(filePath); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
const inside = (root, filePath) => {
  const relative = path.relative(root, filePath);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

async function copySource(root, destination, relative) {
  const source = portablePath(root, relative);
  const stat = await statIfPresent(source);
  if (!stat) {
    if (REQUIRED.has(relative)) throw new Error(`A required application file is missing: ${relative}`);
    return;
  }
  if (stat.isSymbolicLink()) throw new Error(`Symbolic links cannot be exported: ${relative}`);
  const files = stat.isDirectory() ? await listRegularFiles(root, relative) : [relative];
  if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Only regular application files can be exported: ${relative}`);
  for (const file of files) {
    const output = portablePath(destination, file);
    await mkdir(path.dirname(output), { recursive: true });
    await copyFile(portablePath(root, file), output);
  }
}

async function exportEnvironment(root, destination, includeEnv) {
  const envPath = path.join(root, '.env');
  const stat = await statIfPresent(envPath);
  if (stat?.isSymbolicLink() || (stat && !stat.isFile())) throw new Error('The local .env must be a regular file.');
  const source = stat ? await readFile(envPath, 'utf8') : '';
  const parsed = dotenv.parse(source);
  const includesApiKey = includeEnv && Boolean(parsed.OPENAI_API_KEY?.trim());
  const text = includeEnv && stat ? source : [
    '# Portable settings. Add your own API key before using cloud features.',
    ...ENV_VARS.map(key => `${key}=${key === 'OPENAI_API_KEY' || !parsed[key] ? '' : JSON.stringify(parsed[key])}`),
    '',
  ].join('\n');
  await writeFile(path.join(destination, '.env'), text, { mode: 0o600, flag: 'wx' });
  return includesApiKey;
}

function databaseCounts(db) {
  return {
    chapters: db.prepare('SELECT COUNT(*) AS count FROM chapters').get().count,
    tasks: db.prepare('SELECT COUNT(*) AS count FROM sentence_items').get().count,
    recordings: db.prepare('SELECT COUNT(*) AS count FROM recordings').get().count,
    practiceLogs: db.prepare('SELECT COUNT(*) AS count FROM practice_log').get().count,
  };
}

function finishSnapshot(filePath) {
  const db = new Database(filePath, { fileMustExist: true });
  try {
    // A portable snapshot is one file. Runtime startup switches back to WAL.
    db.pragma('journal_mode = DELETE');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) {
      throw new Error('The exported database failed its integrity or reference check.');
    }
    return { schemaVersion: db.pragma('user_version', { simple: true }), ...databaseCounts(db) };
  } finally { db.close(); }
}

async function exportData(root, output, lock) {
  const dataDir = path.join(root, 'data');
  const outputDataDir = path.join(output, 'data');
  await mkdir(path.join(outputDataDir, 'recordings'), { recursive: true });
  const source = path.join(dataDir, 'trainer.sqlite');
  const stat = await statIfPresent(source);
  if (!stat) {
    const empty = openDatabase(outputDataDir);
    empty.close();
    return finishSnapshot(path.join(outputDataDir, 'trainer.sqlite'));
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The source database must be a regular file.');
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The source database did not pass its integrity check.');
    const recordings = db.prepare('SELECT file_name, size_bytes FROM recordings ORDER BY id').all();
    const audioDir = path.join(dataDir, 'recordings');
    const audioStat = await statIfPresent(audioDir);
    if (audioStat?.isSymbolicLink() || (audioStat && !audioStat.isDirectory())) throw new Error('The recordings folder must be a regular directory.');
    for (const row of recordings) {
      lock.assertOwned();
      if (typeof row.file_name !== 'string' || !row.file_name || /[\\/\0]/u.test(row.file_name)
        || row.file_name === '.' || row.file_name === '..') throw new Error('The database contains an unsafe recording filename.');
      const recording = path.join(audioDir, row.file_name);
      const audio = await statIfPresent(recording);
      if (!audio || !audio.isFile() || audio.isSymbolicLink()) throw new Error(`A referenced recording is missing or is not a regular file: ${row.file_name}`);
      if (audio.size !== row.size_bytes) throw new Error(`A referenced recording has an unexpected size: ${row.file_name}`);
      await copyFile(recording, path.join(outputDataDir, 'recordings', row.file_name));
    }
    lock.assertOwned();
    await db.backup(path.join(outputDataDir, 'trainer.sqlite'));
    return finishSnapshot(path.join(outputDataDir, 'trainer.sqlite'));
  } finally { db.close(); }
}

/** Export an offline, self-contained project directory, never node_modules. */
export async function exportPortable({ projectRoot = DEFAULT_ROOT, destination, includeEnv = false } = {}) {
  if (typeof destination !== 'string' || !destination.trim()) throw new Error('Provide a new destination directory outside the current project.');
  const root = await realpath(path.resolve(projectRoot));
  const requested = path.resolve(destination);
  if (await statIfPresent(requested)) throw new Error('The destination already exists. Choose a new empty path; existing files will not be overwritten.');
  const parent = await realpath(path.dirname(requested));
  const output = path.join(parent, path.basename(requested));
  if (inside(root, output)) throw new Error('The destination must be outside the source project.');
  const dataDir = path.join(root, 'data');
  const dataStat = await statIfPresent(dataDir);
  if (dataStat?.isSymbolicLink() || (dataStat && !dataStat.isDirectory())) throw new Error('The data folder must be a regular directory.');
  const lock = await acquireDataLock(dataDir, { purpose: 'portable export' });
  let staging;
  try {
    staging = await mkdtemp(path.join(parent, '.sing-english-export-'));
    for (const relative of SOURCES) await copySource(root, staging, relative);
    const includesApiKey = await exportEnvironment(root, staging, includeEnv);
    const database = await exportData(root, staging, lock);
    const pkg = JSON.parse(await readFile(path.join(staging, 'package.json'), 'utf8'));
    const files = {};
    for (const relative of await listRegularFiles(staging)) {
      lock.assertOwned();
      files[relative] = await fingerprint(portablePath(staging, relative));
    }
    const manifest = {
      format: PORTABLE_FORMAT, formatVersion: PORTABLE_FORMAT_VERSION,
      appVersion: pkg.version, createdAt: new Date().toISOString(),
      includesApiKey, database, files,
    };
    await writeFile(path.join(staging, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    lock.assertOwned();
    if (await statIfPresent(output)) throw new Error('The destination was created while exporting. Choose a new destination.');
    await rename(staging, output);
    staging = null;
    return { destination: output, manifest };
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
    await lock.release();
  }
}

const help = `Usage: npm run portable:export -- /path/to/new-folder [--include-env] [--source-root /path/to/project]

Stop the local Finch application before exporting.
The destination must not exist and must be outside this project.
API keys are omitted by default. --include-env copies the complete local .env.
Copy the resulting folder to the new computer, verify it before first use,
then run bash setup-finch.sh followed by bash sing-english-finch.sh start.`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) console.log(help);
  else {
    try {
      const includeEnv = args.includes('--include-env');
      const paths = [];
      let projectRoot = DEFAULT_ROOT;
      for (let index = 0; index < args.length; index++) {
        if (args[index] === '--include-env') continue;
        if (args[index] === '--source-root') {
          projectRoot = args[++index];
          if (!projectRoot || projectRoot.startsWith('--')) throw new Error('Provide a project path after --source-root.');
        } else paths.push(args[index]);
      }
      if (paths.length !== 1 || paths[0].startsWith('--')) throw new Error(help);
      const result = await exportPortable({ projectRoot, destination: paths[0], includeEnv });
      console.log(`Portable directory created: ${result.destination}`);
      console.log(`${result.manifest.database.chapters} chapters, ${result.manifest.database.tasks} tasks, ${result.manifest.database.recordings} recordings.`);
      console.log(result.manifest.includesApiKey ? 'The local .env was included. Keep this directory private.' : 'API key omitted. Set OPENAI_API_KEY on the new computer.');
      console.log('Verify this directory before first startup with npm run portable:verify.');
    } catch (error) {
      console.error(`Portable export failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
