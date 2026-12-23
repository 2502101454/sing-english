import lockfile from 'proper-lockfile';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export class DataInUseError extends Error {
  constructor() {
    super('This data directory is in use. Stop Sing English, including its Docker container, before exporting or starting another instance. After an unexpected shutdown, wait up to 60 seconds and try again.');
    this.name = 'DataInUseError';
    this.code = 'DATA_IN_USE';
  }
}

/**
 * A heartbeat lease works across native processes and container PID namespaces.
 * All writers and portable exports use the same lease settings.
 */
export async function acquireDataLock(dataDir, { onCompromised } = {}) {
  await mkdir(dataDir, { recursive: true });
  const lockfilePath = path.join(dataDir, '.sing-english.lock');
  let compromised, released = false;
  try {
    await lockfile.lock(dataDir, {
      realpath: true, lockfilePath, stale: 60_000, update: 10_000, retries: 0,
      onCompromised(error) {
        compromised = error;
        onCompromised?.(error);
      },
    });
  } catch (error) {
    if (error.code === 'ELOCKED') throw new DataInUseError();
    throw error;
  }
  return {
    assertOwned() {
      if (released || compromised) throw new Error('The data directory lock was lost. Stop this operation and try again.');
    },
    release() {
      if (released) return Promise.resolve();
      released = true;
      if (compromised) return Promise.resolve();
      try {
        // Remove the lease before the HTTP server's close callbacks run. This
        // lets a restart or offline export acquire it immediately after close.
        lockfile.unlockSync(dataDir, { realpath: true, lockfilePath });
        return Promise.resolve();
      } catch (error) {
        if (error.code === 'ENOENT') return Promise.resolve();
        return Promise.reject(error);
      }
    },
  };
}
