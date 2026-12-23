import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { exportPortable } from '../../scripts/export-portable.js';
import { verifyPortable } from '../../scripts/verify-portable.js';
import { acquireDataLock } from '../../src/storage/dataLock.js';
import {
  initializeEnvironment, checkSourceVersion,
} from '../../scripts/environment.js';
import {
  FINCH_ARTIFACTS, finalizeFinchEnvironment, verifyFinchEnvironment,
} from '../../scripts/finch-environment.js';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const identity = { imageId: `sha256:${'a'.repeat(64)}`, imageOs: 'linux', imageArch: 'arm64' };

async function fixture(t) {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'sing-local-environment-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const source = path.join(parent, 'source with spaces');
  await mkdir(source);
  for (const folder of ['src', 'public', 'scripts']) await mkdir(path.join(source, folder));
  for (const name of ['Dockerfile', '.dockerignore', '.env.example',
    'setup-finch.sh', 'sing-english-finch.sh', 'finch-compose.yaml']) {
    await cp(path.join(repository, name), path.join(source, name));
  }
  await writeFile(path.join(source, 'package.json'), '{"name":"sing-english","version":"0.3.0","type":"module"}');
  await writeFile(path.join(source, 'package-lock.json'), '{"lockfileVersion":3}');
  await writeFile(path.join(source, '.env'), 'OPENAI_API_KEY=fixture-private-key\n');
  await writeFile(path.join(source, 'src', 'fixture.js'), 'export const fixture = true;\n');
  const destination = path.join(parent, 'export with spaces');
  await exportPortable({ projectRoot: source, destination });
  return { source, destination, parent };
}

test('environment initialization is local, preserves existing chapters, and uses the data lease', async t => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'sing-init-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dataDir = path.join(parent, 'data');
  const first = await initializeEnvironment(dataDir);
  assert.equal(first.schemaVersion, 5);
  assert.equal(first.chapters, 0);
  const db = new Database(path.join(dataDir, 'trainer.sqlite'));
  db.exec("INSERT INTO chapters (title,script,created_at,updated_at) VALUES ('Preserved','Keep this text.','2026-12-12','2026-12-12')");
  db.close();
  assert.equal((await initializeEnvironment(dataDir)).chapters, 1);
  const lease = await acquireDataLock(dataDir);
  try { await assert.rejects(initializeEnvironment(dataDir), { code: 'DATA_IN_USE' }); }
  finally { await lease.release(); }
});

test('a saved local image is sealed with its identity, checksums, and the user data manifest', async t => {
  const { destination } = await fixture(t);
  // Synthetic archive: these tests verify packaging, not Finch image execution.
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Local Finch archive fixture');
  await assert.rejects(verifyPortable(destination), /unexpected files/u);
  const sealed = await finalizeFinchEnvironment(destination, identity);
  assert.equal(sealed.includesApiKey, false);
  assert.equal(sealed.image.tag, 'sing-english:finch-local');
  assert.equal(sealed.image.architecture, 'arm64');
  const manifest = JSON.parse(await readFile(path.join(destination, 'portable-manifest.json'), 'utf8'));
  assert.ok(manifest.files[FINCH_ARTIFACTS.archive]);
  assert.ok(manifest.files[FINCH_ARTIFACTS.metadata]);
  assert.ok(manifest.files[FINCH_ARTIFACTS.checksum]);
  const hash = (await readFile(path.join(destination, FINCH_ARTIFACTS.checksum), 'utf8')).trim();
  assert.match(hash, /^[a-f0-9]{64}$/u);
  assert.equal(hash, manifest.files[FINCH_ARTIFACTS.archive].sha256);
  assert.equal((await verifyFinchEnvironment(destination, identity)).image.id, identity.imageId);
  await assert.rejects(finalizeFinchEnvironment(destination, identity), /already been finalized/u);
});

test('restore rejects changed archives and mismatched loaded image identities or CPU architectures', async t => {
  const { destination } = await fixture(t);
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Local Finch archive fixture');
  await finalizeFinchEnvironment(destination, identity);
  await assert.rejects(verifyFinchEnvironment(destination, { imageId: `sha256:${'b'.repeat(64)}` }), /loaded Finch image does not match/u);
  await assert.rejects(verifyFinchEnvironment(destination, { imageOs: 'windows' }), /operating system/u);
  await assert.rejects(verifyFinchEnvironment(destination, { imageArch: 'amd64' }), /different CPU/u);
  // An explicit target rebuild may verify the original archive without requiring
  // the newly built image to have the source machine's image ID/architecture.
  assert.equal((await verifyFinchEnvironment(destination)).image.architecture, 'arm64');
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Changed archive');
  await assert.rejects(verifyFinchEnvironment(destination, identity), /Checksum mismatch/u);
});

test('Finch metadata must agree with the manifest even if its file checksum was re-recorded', async t => {
  const { destination } = await fixture(t);
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Local Finch archive fixture');
  await finalizeFinchEnvironment(destination, identity);
  const metadataPath = path.join(destination, FINCH_ARTIFACTS.metadata);
  const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
  metadata.image.sha256 = 'b'.repeat(64);
  await writeFile(metadataPath, JSON.stringify(metadata));
  const { fingerprint } = await import('../../scripts/portable-files.js');
  const manifestPath = path.join(destination, 'portable-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.files[FINCH_ARTIFACTS.metadata] = await fingerprint(metadataPath);
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyFinchEnvironment(destination, identity), /metadata does not match/u);
});

test('source-root export CLI reads the mounted source and handles spaces without disclosing its key', async t => {
  const { source, parent } = await fixture(t);
  const destination = path.join(parent, 'CLI export with spaces');
  const child = spawnSync(process.execPath, [
    path.join(repository, 'scripts', 'export-portable.js'),
    destination, '--source-root', source,
  ], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.includes('fixture-private-key'), false);
  assert.equal((await verifyPortable(destination)).includesApiKey, false);
});

test('export refuses source/image drift while user data and keys stay independent of image code', async t => {
  const { source, parent } = await fixture(t);
  for (const entry of ['setup-finch.sh', 'sing-english-finch.sh']) {
    await writeFile(path.join(source, entry), '# Fixture application entry\n');
  }
  const image = path.join(parent, 'installed image');
  await cp(source, image, { recursive: true });
  await writeFile(path.join(image, '.env'), 'OPENAI_API_KEY=Different-runtime-key\n');
  assert.ok((await checkSourceVersion(source, image)).files > 0);
  await writeFile(path.join(source, 'src', 'fixture.js'), 'export const changed = true;\n');
  await assert.rejects(checkSourceVersion(source, image), /setup-finch\.sh --rebuild/u);
  await cp(path.join(image, 'src', 'fixture.js'), path.join(source, 'src', 'fixture.js'));
  // A changed startup recipe must not travel with an image built from an older
  // recipe, even when the JavaScript application files still match.
  await writeFile(path.join(source, 'Dockerfile'), 'FROM node:24-bookworm-slim\nCMD ["node", "different-entry.js"]\n');
  await assert.rejects(checkSourceVersion(source, image), /setup-finch\.sh --rebuild/u);
});

test('repeat setup verifies the immutable image while preserving normally changed configuration and data', async t => {
  const { destination } = await fixture(t);
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Local Finch archive fixture');
  await finalizeFinchEnvironment(destination, identity);
  await writeFile(path.join(destination, '.env'), 'OPENAI_API_KEY=changed-after-first-setup\n');
  const db = new Database(path.join(destination, 'data', 'trainer.sqlite'));
  db.exec("INSERT INTO chapters (title,script,created_at,updated_at) VALUES ('New chapter','Saved after setup.','2026-12-12','2026-12-12')");
  db.close();
  await writeFile(path.join(destination, '.sing-english-finch-installed'), 'Fixture installation marker');
  await assert.rejects(verifyFinchEnvironment(destination), /unexpected files|Checksum mismatch/u);
  const repeated = await verifyFinchEnvironment(destination, identity, { installed: true });
  assert.equal(repeated.image.id, identity.imageId);
  assert.equal(await readFile(path.join(destination, '.env'), 'utf8'), 'OPENAI_API_KEY=changed-after-first-setup\n');
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Corrupt archive');
  await assert.rejects(verifyFinchEnvironment(destination, identity, { installed: true }), /Checksum mismatch/u);
});

test('Finch archives and metadata verify the same user data snapshot', async t => {
  const { destination } = await fixture(t);
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Synthetic Finch image archive');
  const result = await finalizeFinchEnvironment(destination, identity);
  assert.equal(result.image.tag, 'sing-english:finch-local');
  assert.equal(result.image.archive, 'finch-image.tar');
  assert.equal(result.includesApiKey, false);
  assert.equal((await verifyFinchEnvironment(destination, identity)).database.tasks, 0);
  const manifest = JSON.parse(await readFile(path.join(destination, 'portable-manifest.json'), 'utf8'));
  assert.ok(manifest.files['finch-image.tar']);
  assert.ok(manifest.files['finch-image.sha256']);
  assert.ok(manifest.files['finch-environment.json']);
  await assert.rejects(verifyFinchEnvironment(destination, { imageArch: 'amd64' }), /different CPU architecture/u);
  await writeFile(path.join(destination, '.env'), 'OPENAI_API_KEY=changed-local-fixture\n');
  assert.equal((await verifyFinchEnvironment(destination, identity, { installed: true })).image.id, identity.imageId);
  await writeFile(path.join(destination, FINCH_ARTIFACTS.archive), 'Changed archive');
  await assert.rejects(verifyFinchEnvironment(destination, identity, { installed: true }), /Checksum mismatch/u);
});

test('portable sealing allows only the known local image archive names', async t => {
  const { destination } = await fixture(t);
  await assert.rejects(verifyPortable(destination, {
    allowUnsealedImage: true, unsealedImageArchive: '.env',
  }), /archive name is not supported/u);
});
