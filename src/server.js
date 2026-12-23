import dotenv from 'dotenv';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadSettings } from './config.js';
import { validateEquivalenceTable, EQUIVALENCE_ROWS } from './core/equivalenceTable.js';
import { openDatabase } from './db/database.js';
import { sweep } from './storage/sweep.js';
import { createApp } from './http/app.js';
import { redactSecret } from './providers/providerError.js';
import { acquireDataLock } from './storage/dataLock.js';

export async function startServer({ env = process.env, dataDir, port, host = '127.0.0.1', logger = console } = {}) {
  const parsed = loadSettings(env, dataDir ? { dataDir } : {});
  if (!parsed.ok) throw new Error(parsed.errors.map((error) => `${error.variable}: ${error.message}`).join('\n'));
  const settings = parsed.settings;
  if (port !== undefined) settings.port = port;
  const table = validateEquivalenceTable(EQUIVALENCE_ROWS);
  if (!table.ok) throw new Error(`Invalid equivalence table: ${JSON.stringify(table.violations)}`);
  let db;
  let app;
  let dataLock;
  // Reserve the port before touching data: a second startup must never sweep a live process's files.
  const server = createServer((req, res) => {
    if (app) return app(req, res);
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('The local server is starting. Please refresh shortly.');
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(settings.port, host, resolve);
    });
    dataLock = await acquireDataLock(settings.dataDir, {
      onCompromised() {
        logger.error?.('The data directory lock was lost. The local server is stopping to protect your data.');
        app?.locals.services.close?.();
        server.closeAllConnections();
        server.close();
        if (db?.open) db.close();
      },
    });
    server.once('close', () => { dataLock.release().catch(error => logger.error?.(error.message)); });
    db = openDatabase(settings.dataDir);
    const result = await sweep({ db, dataDir: settings.dataDir });
    logger.log(`sweep: removed ${result.orphanFiles ?? result.removedFiles ?? 0} orphan files, ${result.orphanRows ?? result.removedRows ?? 0} orphan recording rows`);
    if (!settings.apiKeyConfigured) logger.log('OPENAI_API_KEY is not configured. Local features are available; transcription requires an API key. See docs/SETUP.md (e).');
    app = createApp({ settings, db });
    logger.log(`http://127.0.0.1:${server.address().port}`);
    return { app, server, db, settings, dataLock };
  } catch (error) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db?.close();
    await dataLock?.release();
    if (error.code === 'EADDRINUSE') throw new Error(`Port ${settings.port} is already in use. Change PORT in .env, then try again.`);
    if (error.code === 'DATA_IN_USE') throw error;
    throw new Error(redactSecret(`Could not start the server (${settings.dataDir}): ${error.message}. See docs/SETUP.md (f) for data recovery.`, settings.apiKey));
  }
}

export async function runServerCli({ host = '127.0.0.1' } = {}) {
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
  try {
    const { server, db, app, dataLock } = await startServer({ host });
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      app.locals.services.close?.();
      server.closeAllConnections();
      server.close(async () => {
        if (db.open) db.close();
        await dataLock.release();
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error(redactSecret(error.message, process.env.OPENAI_API_KEY?.trim()));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runServerCli();
