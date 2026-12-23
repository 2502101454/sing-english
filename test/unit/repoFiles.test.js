import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV_VARS } from '../../src/config.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(path.join(root, file), 'utf8');

test('setup includes all seven sections, executable scripts, and exact environment keys', () => {
  const setup = read('docs/SETUP.md');
  for (const section of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) assert.ok(setup.includes(`## (${section})`));
  for (const command of ['npm install', 'npm start', 'npm run dev', 'npm test']) assert.ok(setup.includes(command));
  const pkg = JSON.parse(read('package.json'));
  for (const script of ['start', 'dev', 'test']) assert.ok(pkg.scripts[script]);
  const declared = [...setup.matchAll(/^\| `([A-Z_]+)` \|/gm)].map(match => match[1]);
  assert.deepEqual(declared.sort(), [...ENV_VARS].sort());
  assert.ok(setup.includes('trainer.sqlite'));
  assert.ok(setup.includes('recordings/'));
  assert.ok(read('README.md').includes('docs/SETUP.md'));
  assert.ok(read('README.md').includes('docs/PHILOSOPHY.md'));
  assert.ok(read('.gitignore').split('\n').includes('.env'));
  assert.ok(read('.gitignore').split('\n').includes('data/'));
  for (const name of ['pdf-parse', 'pdfjs-dist', 'pdf-lib']) assert.equal(name in pkg.dependencies, false);
});

test('browser files have no external requests and pure core never imports infrastructure', () => {
  function files(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
      ? files(path.join(directory, entry.name))
      : [path.join(directory, entry.name)]);
  }
  for (const file of files(path.join(root, 'public'))) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /https?:\/\//, file);
  }
  for (const file of files(path.join(root, 'src/core')).filter(file => file.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /(?:from|import\s*\()\s*['"][^'"]*(?:providers|http|db)\//, file);
  }
});
