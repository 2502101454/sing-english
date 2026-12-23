import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { publicSettings } from '../config.js';
import { validatePdfUpload, validateScript } from '../core/validation.js';
import { transcribe } from '../providers/openaiTranscriber.js';
import { generateBrief } from '../providers/openaiChat.js';
import { ProviderError } from '../providers/providerError.js';
import {
  extractPdfLocally, structurePdfText, structureText, normalizeLocalPdfExtraction,
  normalizeTextStructure, PDF_EXTRACTION_TIMEOUT_MS,
} from '../providers/openaiPdfExtractor.js';
import { createServices } from '../services/index.js';
import { createEventBus, eventStream } from './sse.js';
import { HttpError, errorHandler } from './errors.js';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const IMPORT_TTL_MS = 30 * 60 * 1000;
const MAX_IMPORTS = 32;
const validId = (raw) => {
  if (!/^[1-9]\d*$/.test(String(raw)) || !Number.isSafeInteger(Number(raw))) throw new HttpError(404, 'NOT_FOUND', 'Item not found.');
  return Number(raw);
};

export function createApp({ settings, db, dataDir = settings.dataDir, providers = {}, fetch: fetchImpl = globalThis.fetch, events = createEventBus() }) {
  const app = express();
  // Source tokens prove a local upload; separate review tokens prove explicit
  // Send completed for the exact edited text. Neither retains transcript bytes.
  const imports = new Map();
  const structureBusy = new Map();
  const textHash = text => createHash('sha256').update(text).digest('hex');
  const pruneImports = () => {
    for (const [id, proof] of imports) if (proof.expiresAt <= Date.now()) imports.delete(id);
  };
  const reserveProofSlot = sourceId => {
    pruneImports();
    const protectedSources = new Set(structureBusy.values());
    while (imports.size >= MAX_IMPORTS) {
      const oldest = [...imports.keys()].find(id => id !== sourceId && !protectedSources.has(id));
      if (!oldest) throw new HttpError(409, 'BUSY', 'Too many text imports are being processed. Wait for an import to finish, then try again.');
      imports.delete(oldest);
    }
  };
  const saveProof = proof => {
    reserveProofSlot(proof.sourceId);
    const id = randomUUID();
    imports.set(id, { ...proof, expiresAt: Date.now() + IMPORT_TTL_MS });
    return id;
  };
  async function textOperation(req, res, operation, inputMode = 'pdf') {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const disconnected = () => { if (!res.writableEnded) abort(); };
    req.once('aborted', abort);
    res.once('close', disconnected);
    const timer = setTimeout(
      () => controller.abort(new DOMException('Text processing deadline exceeded.', 'TimeoutError')),
      PDF_EXTRACTION_TIMEOUT_MS,
    );
    try {
      const result = await operation(controller.signal);
      if (controller.signal.aborted) throw new ProviderError('network');
      return result;
    } catch (error) {
      if (controller.signal.reason?.name === 'TimeoutError') throw new ProviderError('network', { hint: `${inputMode === 'pdf' ? 'pdf' : 'text'}_timeout` });
      throw error;
    } finally {
      clearTimeout(timer);
      req.removeListener('aborted', abort);
      res.removeListener('close', disconnected);
    }
  }
  app.disable('x-powered-by');
  const boundProviders = {
    transcribe: (args) => transcribe({ ...args, fetch: fetchImpl }),
    generateBrief: (args) => generateBrief({ ...args, fetch: fetchImpl }),
    extractPdfLocally: (args) => extractPdfLocally(args),
    structurePdfText: (args) => structurePdfText({ ...args, fetch: fetchImpl }),
    structureText: (args) => structureText({ ...args, fetch: fetchImpl }),
    ...providers,
  };
  const services = createServices({ settings, db, dataDir, providers: boundProviders, events });
  app.locals.services = services;
  app.locals.events = events;
  app.use((req, res, next) => {
    const host = req.headers.host ?? '';
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) return next(new HttpError(403, 'FORBIDDEN', 'Access the local server through localhost or 127.0.0.1.'));
    const origin = req.headers.origin;
    if ((origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') {
      return next(new HttpError(403, 'FORBIDDEN', 'Only pages from the same origin may access the local server.'));
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.get('/api/health', (req, res) => res.json({ ok: true, apiKeyConfigured: settings.apiKeyConfigured }));
  app.get('/api/settings', (req, res) => res.json(publicSettings(settings)));
  app.get('/api/events', eventStream(events));
  app.get('/api/chapters', (req, res) => res.json({ chapters: services.chapters.list() }));
  app.post('/api/chapters', async (req, res) => {
    const payload = { ...req.body, inputMode: req.body?.inputMode ?? 'custom' };
    const { inputMode } = payload;
    if (!['pdf', 'custom'].includes(inputMode)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Choose PDF transcript or custom text.', { field: 'inputMode' });
    }
    const pdf = inputMode === 'pdf';
    pruneImports();
    const importProof = typeof payload.importId === 'string' ? imports.get(payload.importId) : undefined;
    if (!importProof || importProof.kind !== 'review' || importProof.inputMode !== inputMode) {
      throw new HttpError(409, pdf ? 'PDF_IMPORT_REQUIRED' : 'TEXT_IMPORT_REQUIRED',
        'Review the full text and click Send before creating this chapter.');
    }
    const sourceText = payload.sourceText ?? (pdf ? payload.extractionText : undefined);
    const conflictingAliases = pdf && typeof payload.sourceText === 'string'
      && typeof payload.extractionText === 'string' && payload.sourceText !== payload.extractionText;
    if (conflictingAliases || typeof sourceText !== 'string' || textHash(sourceText) !== importProof.sourceHash) {
      throw new HttpError(409, pdf ? 'PDF_REVIEW_REQUIRED' : 'TEXT_REVIEW_REQUIRED',
        'The source text changed after Send. Send the revised text again before creating this chapter.');
    }
    if (typeof payload.recognitionContext !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Review the generated recognition context before creating this chapter.', { field: 'recognitionContext' });
    }
    if (!Array.isArray(payload.tasks)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Review the generated tasks before creating this chapter.', { field: 'tasks' });
    }
    payload.sourceText = sourceText;
    // Consume before creation so concurrent submits cannot create duplicates.
    imports.delete(payload.importId);
    try {
      const result = await services.chapters.create(payload);
      res.status(201).json(result);
    } catch (error) {
      // Validation can be corrected without another paid Send. Never restore a
      // token after an unexpected error that might follow a committed creation.
      if (error.status === 400 && importProof.expiresAt > Date.now()) {
        reserveProofSlot(importProof.sourceId);
        imports.set(payload.importId, importProof);
      }
      throw error;
    }
  });
  app.get('/api/chapters/:id', (req, res) => res.json(services.chapters.get(validId(req.params.id))));
  app.patch('/api/chapters/:id', async (req, res) => res.json(await services.chapters.update(validId(req.params.id), req.body ?? {})));
  app.delete('/api/chapters/:id', async (req, res) => {
    await services.chapters.remove(validId(req.params.id));
    res.sendStatus(204);
  });
  app.put('/api/chapters/:id/brief', async (req, res) => res.json(await services.briefs.update(validId(req.params.id), req.body ?? {})));
  app.post('/api/chapters/:id/brief/regenerate', async (req, res) => {
    await services.briefs.regenerate(validId(req.params.id));
    res.status(202).json({ briefStatus: 'generating' });
  });
  app.post('/api/chapters/:id/recordings', express.raw({ type: 'audio/*', limit: '200mb' }), async (req, res) => {
    const kind = req.query.kind;
    const mimeType = (req.headers['content-type'] ?? '').split(';')[0].toLowerCase();
    if (!['audio/webm', 'audio/mp4'].includes(mimeType) || !Buffer.isBuffer(req.body) || !req.body.length) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Upload a non-empty WebM or MP4 recording.', { field: 'audio' });
    }
    if (!['chapter', 'item', 'batch'].includes(kind)) throw new HttpError(400, 'VALIDATION_ERROR', 'The recording kind must be chapter, item, or batch.', { field: 'kind' });
    let itemIds = [];
    if (kind === 'batch') {
      if (typeof req.query.itemIds !== 'string' || !/^[1-9]\d*(?:,[1-9]\d*)+$/u.test(req.query.itemIds)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Select at least two different task IDs for continuous reading.', { field: 'itemIds' });
      }
      itemIds = req.query.itemIds.split(',').map(Number);
    }
    const durationMs = Number(req.query.durationMs);
    if (!/^\d+$/.test(String(req.query.durationMs)) || !Number.isInteger(durationMs) || durationMs < 1000 || durationMs > 1800000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Recordings must be between 1 second and 30 minutes long.', { field: 'durationMs' });
    }
    const result = await services.recordings.save({
      chapterId: validId(req.params.id), kind,
      itemId: kind === 'item' ? validId(req.query.itemId) : null,
      itemIds,
      durationMs, mimeType, bytes: req.body,
    });
    res.status(201).json(result);
  });
  app.post('/api/recordings/:id/retranscribe', async (req, res) => {
    await services.recordings.retranscribe(validId(req.params.id));
    res.status(202).json({ transcribeStatus: 'transcribing' });
  });
  app.get('/api/recordings/:id/audio', async (req, res) => {
    const id = validId(req.params.id);
    const recording = services.recordings.get(id);
    const { filePath } = services.recordings.audioPath(id);
    res.type(recording.mimeType);
    res.sendFile(filePath, { dotfiles: 'deny', cacheControl: false }, (error) => {
      if (error) errorHandler(settings)(error.status === 404 ? new HttpError(404, 'NOT_FOUND', 'The recording file is no longer available.') : error, req, res, () => {});
    });
  });
  const pdfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 * 1024 * 1024, files: 1, fields: 0 } });
  app.post('/api/pdf/extract', pdfUpload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a PDF file.', { field: 'file' });
    const validation = validatePdfUpload({ originalName: req.file.originalname, mimeType: req.file.mimetype, sizeBytes: req.file.size });
    if (!validation.ok) throw new HttpError(400, 'VALIDATION_ERROR', validation.message, { limit: validation.limit, field: 'file' });
    const filename = path.basename(req.file.originalname);
    const extracted = await textOperation(req, res, signal => boundProviders.extractPdfLocally({
      pdf: req.file.buffer, filename, signal,
    }));
    const result = normalizeLocalPdfExtraction(extracted, filename);
    const importId = saveProof({ kind: 'source', inputMode: 'pdf', filename, coverage: result.coverage });
    res.json({ ...result, importId });
  });
  const structureReviewedText = async (req, res, forcedMode) => {
    pruneImports();
    const payload = req.body ?? {};
    const inputMode = forcedMode ?? payload.inputMode;
    if (!['pdf', 'custom'].includes(inputMode) || (forcedMode && payload.inputMode && payload.inputMode !== forcedMode)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Choose PDF transcript or custom text.', { field: 'inputMode' });
    }
    const pdf = inputMode === 'pdf';
    const sourceText = payload.sourceText ?? (pdf ? payload.extractionText : undefined);
    if (pdf && typeof payload.sourceText === 'string' && typeof payload.extractionText === 'string'
      && payload.sourceText !== payload.extractionText) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Provide one consistent source text.', { field: 'sourceText' });
    }
    const valid = validateScript(sourceText);
    if (!valid.ok) throw new HttpError(400, 'VALIDATION_ERROR', valid.message, { field: 'sourceText' });
    const proof = typeof payload.importId === 'string' ? imports.get(payload.importId) : undefined;
    const sourceId = pdf && proof?.inputMode === 'pdf' ? (proof.kind === 'source' ? payload.importId : proof.sourceId) : undefined;
    const source = sourceId ? imports.get(sourceId) : undefined;
    if (pdf && (!source || source.kind !== 'source' || source.inputMode !== 'pdf')) {
      throw new HttpError(409, 'PDF_IMPORT_REQUIRED', 'Upload a PDF before sending its text. If the review expired, upload it again.');
    }
    if (!pdf && payload.importId && (!proof || proof.kind !== 'review' || proof.inputMode !== 'custom')) {
      throw new HttpError(409, 'TEXT_IMPORT_REQUIRED', 'The text review expired or belongs to another mode. Click Send again without the old review.');
    }
    if (!settings.apiKeyConfigured) throw new HttpError(409, 'API_KEY_MISSING', 'Set OPENAI_API_KEY in .env, then restart the local server.');
    const busyKey = `${inputMode}:${textHash(sourceText)}`;
    if (structureBusy.has(busyKey) || structureBusy.size >= MAX_IMPORTS) {
      throw new HttpError(409, 'BUSY', 'This text is already being sent, or too many requests are running. Wait for a request to finish before sending again.');
    }
    structureBusy.set(busyKey, sourceId);
    try {
      const structured = await textOperation(req, res, signal => {
        const args = { settings, inputMode, sourceText, filename: source?.filename, signal };
        // Existing PDF integrations can inject their provider without creating
        // a separate endpoint path. Production uses the same text provider.
        return pdf && providers.structurePdfText && !providers.structureText
          ? boundProviders.structurePdfText({ ...args, extractionText: sourceText })
          : boundProviders.structureText(args);
      }, inputMode);
      const result = normalizeTextStructure(structured, { inputMode, sourceText, filename: source?.filename });
      pruneImports();
      if (pdf && !imports.has(sourceId)) throw new HttpError(409, 'PDF_IMPORT_REQUIRED', 'The PDF review expired. Upload the PDF again.');
      const importId = saveProof({
        kind: 'review', inputMode, sourceHash: textHash(sourceText),
        ...(pdf ? { sourceId, filename: source.filename, coverage: source.coverage } : {}),
      });
      res.json({ ...result, ...(pdf ? { coverage: source.coverage } : {}), importId });
    } finally {
      structureBusy.delete(busyKey);
    }
  };
  app.post('/api/text/structure', (req, res) => structureReviewedText(req, res));
  app.post('/api/pdf/structure', (req, res) => structureReviewedText(req, res, 'pdf'));
  // Only these pure functions are shared with the browser, never server configuration.
  for (const file of ['normalizer.js', 'equivalenceTable.js', 'taskParser.js']) {
    app.get(`/src/core/${file}`, (req, res) => res.sendFile(path.join(projectRoot, 'src/core', file)));
  }
  app.use('/api', (req, res, next) => next(new HttpError(404, 'NOT_FOUND', 'API endpoint not found.')));
  app.use(express.static(path.join(projectRoot, 'public'), { dotfiles: 'deny' }));
  app.use((req, res, next) => next(new HttpError(404, 'NOT_FOUND', 'Page not found.')));
  app.use(errorHandler(settings));
  return app;
}
