import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const MANIFEST_NAME = 'portable-manifest.json';
export const PORTABLE_FORMAT = 'sing-english-portable';
export const PORTABLE_FORMAT_VERSION = 1;

export function portablePath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0') || relative.includes(':')
    || path.posix.isAbsolute(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('The portable manifest contains an unsafe file path.');
  }
  return path.join(root, ...relative.split('/'));
}

export async function listRegularFiles(root, prefix = '', { ignoreTopLevel = [] } = {}) {
  const entries = await readdir(prefix ? portablePath(root, prefix) : root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || (!prefix && ignoreTopLevel.includes(entry.name))) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = portablePath(root, relative);
    const stat = await lstat(fullPath);
    if (stat.isSymbolicLink()) throw new Error(`Symbolic links are not supported in portable files: ${relative}`);
    if (stat.isDirectory()) files.push(...await listRegularFiles(root, relative, { ignoreTopLevel }));
    else if (stat.isFile()) files.push(relative);
    else throw new Error(`Only regular files can be exported: ${relative}`);
  }
  return files.sort();
}

export async function fingerprint(filePath) {
  const stat = await lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('A portable file is missing or is not a regular file.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return { bytes: stat.size, sha256: hash.digest('hex') };
}
