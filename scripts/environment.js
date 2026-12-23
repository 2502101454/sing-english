import { lstat, readFile, realpath, rename, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../src/db/database.js';
import { acquireDataLock } from '../src/storage/dataLock.js';
import { sweep } from '../src/storage/sweep.js';
import { verifyPortable } from './verify-portable.js';
import { fingerprint, listRegularFiles, MANIFEST_NAME, PORTABLE_FORMAT, PORTABLE_FORMAT_VERSION } from './portable-files.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const APPLICATION_FILES = [
  'src', 'public', 'scripts', 'package.json', 'package-lock.json',
  'Dockerfile', '.dockerignore', '.env.example',
  'setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml',
];

const architecture = value => ({ x86_64: 'amd64', aarch64: 'arm64' }[value] ?? value);

function imageIdentity({ imageId, imageOs, imageArch }, runtime = 'container') {
  if (!/^sha256:[a-f0-9]{64}$/u.test(imageId ?? '')) throw new Error(`A valid local ${runtime} image ID is required.`);
  if (imageOs !== 'linux') throw new Error('Sing English requires Linux containers.');
  const arch = architecture(imageArch);
  if (!['amd64', 'arm64'].includes(arch)) throw new Error(`The ${runtime} image architecture must be amd64 or arm64.`);
  return { id: imageId, os: imageOs, architecture: arch };
}

async function readJson(filePath, description) {
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error();
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    throw new Error(`The ${description} is missing or invalid.`);
  }
}

/** Initialize or migrate local data without opening a port or calling a provider. */
export async function initializeEnvironment(dataDir = path.join(ROOT, 'data')) {
  const lease = await acquireDataLock(dataDir);
  let db;
  try {
    db = openDatabase(dataDir);
    const swept = await sweep({ db, dataDir });
    return {
      schemaVersion: db.pragma('user_version', { simple: true }),
      chapters: db.prepare('SELECT COUNT(*) AS count FROM chapters').get().count,
      ...swept,
    };
  } finally {
    if (db?.open) db.close();
    await lease.release();
  }
}

/** Do not pair current host application files with an older installed image. */
export async function checkSourceVersion(projectRoot, imageRoot = ROOT) {
  const source = await realpath(path.resolve(projectRoot));
  const image = await realpath(path.resolve(imageRoot));
  async function applicationFiles(root) {
    const files = [];
    for (const relative of APPLICATION_FILES) {
      const fullPath = path.join(root, relative);
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) throw new Error(`Application files must not be symbolic links: ${relative}`);
      if (stat.isDirectory()) files.push(...await listRegularFiles(root, relative));
      else if (stat.isFile()) files.push(relative);
      else throw new Error(`Invalid application file: ${relative}`);
    }
    return files.sort();
  }
  const sourceFiles = await applicationFiles(source);
  const imageFiles = await applicationFiles(image);
  const message = 'The application source differs from the installed container image. Run bash setup-finch.sh --rebuild before exporting.';
  if (JSON.stringify(sourceFiles) !== JSON.stringify(imageFiles)) throw new Error(message);
  for (const relative of sourceFiles) {
    const [expected, actual] = await Promise.all([
      fingerprint(path.join(image, relative)), fingerprint(path.join(source, relative)),
    ]);
    if (expected.sha256 !== actual.sha256) throw new Error(message);
  }
  return { files: sourceFiles.length };
}

/** Seal an image saved by the host CLI into a freshly exported local directory. */
export async function finalizeImageEnvironment(directory, identity, artifacts) {
  const { image: imageTag, archive: archiveName, metadata: metadataName,
    checksum: checksumName, format, runtime } = artifacts;
  const image = imageIdentity(identity, runtime);
  const root = await realpath(path.resolve(directory));
  await verifyPortable(root, { allowUnsealedImage: true, unsealedImageArchive: archiveName });
  const manifest = await readJson(path.join(root, MANIFEST_NAME), 'portable manifest');
  if (manifest.files[archiveName] || manifest.files[metadataName] || manifest.files[checksumName]) {
    throw new Error(`This ${runtime} environment has already been finalized. Export to a new directory.`);
  }
  const archive = await fingerprint(path.join(root, archiveName));
  if (!archive.bytes) throw new Error(`The saved ${runtime} image is empty.`);
  const metadata = {
    format, formatVersion: 1, appVersion: manifest.appVersion,
    createdAt: new Date().toISOString(),
    image: { tag: imageTag, ...image, archive: archiveName, ...archive },
  };
  // Never rewrite application data or configuration while sealing a bundle.
  await writeFile(path.join(root, checksumName), `${archive.sha256}\n`, { flag: 'wx', mode: 0o600 });
  await writeFile(path.join(root, metadataName), `${JSON.stringify(metadata, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  for (const relative of [archiveName, checksumName, metadataName]) {
    manifest.files[relative] = await fingerprint(path.join(root, relative));
  }
  const temporary = path.join(root, `.portable-manifest-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path.join(root, MANIFEST_NAME));
  } finally {
    await rm(temporary, { force: true });
  }
  return verifyImageEnvironment(root, identity, { artifacts });
}

/** Check the entire transferred directory and, when supplied, the loaded image. */
export async function verifyImageEnvironment(directory = ROOT, identity = {}, {
  installed = false, artifacts,
} = {}) {
  const { image: imageTag, archive: archiveName, metadata: metadataName,
    checksum: checksumName, format, runtime } = artifacts;
  let verified;
  if (installed) {
    // The host CLI permits this only after its saved installation marker
    // matches the transferred archive. Saved data and .env are mutable after
    // first initialization; the original image archive and metadata are not.
    const root = await realpath(path.resolve(directory));
    const manifest = await readJson(path.join(root, MANIFEST_NAME), 'portable manifest');
    if (manifest.format !== PORTABLE_FORMAT || manifest.formatVersion !== PORTABLE_FORMAT_VERSION
      || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
      throw new Error('This is not a supported portable environment.');
    }
    for (const relative of [archiveName, metadataName, checksumName]) {
      const expected = manifest.files[relative];
      if (!expected || !Number.isSafeInteger(expected.bytes) || expected.bytes < 1
        || !/^[a-f0-9]{64}$/u.test(expected.sha256 ?? '')) throw new Error(`The ${runtime} image manifest is invalid.`);
      const actual = await fingerprint(path.join(root, relative));
      if (expected.sha256 !== actual.sha256 || expected.bytes !== actual.bytes) {
        throw new Error(`Checksum mismatch: ${relative}. Copy the local ${runtime} environment again.`);
      }
    }
    verified = { root, appVersion: manifest.appVersion, database: manifest.database,
      includesApiKey: manifest.includesApiKey, files: 3 };
  } else verified = await verifyPortable(directory);
  const root = verified.root;
  const metadata = await readJson(path.join(root, metadataName), `${runtime} environment metadata`);
  const image = metadata?.image;
  if (metadata?.format !== format || metadata.formatVersion !== 1
    || metadata.appVersion !== verified.appVersion || image?.tag !== imageTag || image.archive !== archiveName) {
    throw new Error(`This is not a supported local ${runtime} environment.`);
  }
  imageIdentity({ imageId: image.id, imageOs: image.os, imageArch: image.architecture }, runtime);
  const manifest = await readJson(path.join(root, MANIFEST_NAME), 'portable manifest');
  const archive = manifest.files[archiveName];
  if (!archive || archive.bytes !== image.bytes || archive.sha256 !== image.sha256
    || !manifest.files[metadataName] || !manifest.files[checksumName]) {
    throw new Error(`The ${runtime} image metadata does not match the portable manifest.`);
  }
  const checksum = (await readFile(path.join(root, checksumName), 'utf8')).trim();
  if (checksum !== archive.sha256) throw new Error(`The local ${runtime} image checksum does not match.`);
  if (identity.imageId && identity.imageId !== image.id) throw new Error(`The loaded ${runtime} image does not match this environment.`);
  if (identity.imageOs && identity.imageOs !== image.os) throw new Error(`The loaded ${runtime} image operating system does not match.`);
  if (identity.imageArch && architecture(identity.imageArch) !== image.architecture) {
    throw new Error(`The saved ${runtime} image has a different CPU architecture. Run setup with --rebuild on the target computer.`);
  }
  return { ...verified, image };
}

export function parseEnvironmentOptions(args) {
  const options = {}, positional = [];
  let installed = false;
  const names = { '--image-id': 'imageId', '--image-os': 'imageOs', '--image-arch': 'imageArch' };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--installed') installed = true;
    else if (names[arg]) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Provide a value after ${arg}.`);
      if (options[names[arg]]) throw new Error(`Only one ${arg} is allowed.`);
      options[names[arg]] = value;
    } else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  return { options, positional, installed };
}

