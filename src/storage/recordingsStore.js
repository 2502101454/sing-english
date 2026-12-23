import { open, rename, unlink, readdir } from 'node:fs/promises';
import path from 'node:path';

function recordingPath(dataDir, fileName) {
  if (typeof fileName !== 'string' || !fileName || path.basename(fileName) !== fileName) {
    throw new Error('Invalid recording filename.');
  }
  return path.join(dataDir, 'recordings', fileName);
}

export async function syncDirectory(directoryPath, { platform = process.platform, openDirectory = open } = {}) {
  let directory;
  try {
    directory = await openDirectory(directoryPath, 'r');
    await directory.sync();
  } catch (error) {
    // Windows can deny opening or flushing a directory even after the file was
    // synced and renamed successfully. Other failures still abort the save.
    if (platform !== 'win32' || error.code !== 'EPERM') throw error;
  } finally {
    await directory?.close();
  }
}

export async function writeRecordingFile(dataDir, fileName, bytes, directorySyncOptions) {
  const destination = recordingPath(dataDir, fileName);
  const temporary = recordingPath(dataDir, `.tmp-${fileName}`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, destination);
    await syncDirectory(path.dirname(destination), directorySyncOptions);
  } catch (error) {
    await handle?.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    await unlink(destination).catch(() => {});
    throw error;
  }
}

export async function deleteRecordingFile(dataDir, fileName) {
  try {
    await unlink(recordingPath(dataDir, fileName));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function listRecordingFiles(dataDir) {
  const entries = await readdir(path.join(dataDir, 'recordings'), { withFileTypes: true });
  return entries.filter(entry => entry.isFile() || entry.isSymbolicLink()).map(entry => entry.name);
}
