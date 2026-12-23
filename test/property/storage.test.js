// Feature: english-shadowing-trainer, Property 25: 每个对象至多一条录音且无孤儿
// Feature: english-shadowing-trainer, Property 26: 录音保存后读回逐字节一致
import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/db/database.js';
import { createServices } from '../../src/services/index.js';

test('random recording replacement sequences match the latest-recording model and round-trip bytes', async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(fc.record({
      target: fc.integer({ min: 0, max: 2 }),
      bytes: fc.uint8Array({ minLength: 1, maxLength: 1024 }),
      mimeType: fc.constantFrom('audio/webm', 'audio/mp4'),
      durationMs: fc.integer({ min: 1000, max: 1800000 }),
    }), { minLength: 1, maxLength: 12 }),
    async operations => {
      const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sing-english-property-'));
      const db = openDatabase(dataDir);
      const services = createServices({
        settings: { apiKeyConfigured: false }, db, dataDir, events: new EventEmitter(),
        providers: {
          generateBrief: () => { throw new Error('Unexpected provider request'); },
          transcribe: () => { throw new Error('Unexpected provider request'); },
        },
      });
      try {
        const chapter = services.chapters.create({ title: 'Property', script: 'First paragraph.\n\nSecond paragraph.' });
        const model = new Map();
        for (const operation of operations) {
          const itemId = operation.target ? chapter.items[operation.target - 1].id : null;
          const result = await services.recordings.save({
            chapterId: chapter.chapter.id, itemId, kind: itemId ? 'item' : 'chapter',
            bytes: operation.bytes, mimeType: operation.mimeType, durationMs: operation.durationMs,
          });
          assert.equal(result.replacedRecordingId, model.get(operation.target) ?? null);
          model.set(operation.target, result.recording.id);
          const row = db.prepare('SELECT * FROM recordings WHERE id=?').get(result.recording.id);
          assert.deepEqual(new Uint8Array(await readFile(services.recordings.audioPath(row.id).filePath)), operation.bytes);
          assert.equal(row.size_bytes, operation.bytes.byteLength);
          assert.equal(row.duration_ms, operation.durationMs);
          assert.equal(row.mime_type, operation.mimeType);
          assert.equal(path.basename(row.file_name), row.file_name);
          assert.ok(row.file_name.endsWith(operation.mimeType === 'audio/mp4' ? '.m4a' : '.webm'));
          const rows = db.prepare('SELECT * FROM recordings').all();
          assert.equal(rows.length, model.size);
          assert.deepEqual(new Set(rows.map(recording => recording.id)), new Set(model.values()));
          assert.deepEqual(new Set(await readdir(path.join(dataDir, 'recordings'))), new Set(rows.map(recording => recording.file_name)));
          assert.ok(services.chapters.get(chapter.chapter.id).items.every(item => item.score === 0));
        }
        await services.chapters.remove(chapter.chapter.id);
        assert.deepEqual(await readdir(path.join(dataDir, 'recordings')), []);
      } finally {
        services.close();
        db.close();
        await rm(dataDir, { recursive: true, force: true });
      }
    },
  ), { numRuns: 100 });
});
