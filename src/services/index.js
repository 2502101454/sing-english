import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseTasks, validateTasks, tasksToScript } from '../core/taskParser.js';
import { compareChapter, compareItem } from '../core/comparator.js';
import { validateTitle, validateScript } from '../core/validation.js';
import { sanitizeBrief, validateBrief, formatRecognitionContext } from '../core/briefText.js';
import { validateBriefSafety, safeTranscriptionBrief } from '../core/briefSafety.js';
import { groundBriefKeyTerms } from '../core/keyTermGrounding.js';
import { validateGeneratedRecognitionContext } from '../core/recognitionContextPolicy.js';
import { writeRecordingFile, deleteRecordingFile } from '../storage/recordingsStore.js';

export class ServiceError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    Object.assign(this, { status, code }, details);
  }
}

const AUDIO_LIMIT = 25 * 1024 * 1024;
const now = () => new Date().toISOString();
const parse = (value, fallback = []) => value ? JSON.parse(value) : fallback;

function publicRecording(row) {
  if (!row) return null;
  return {
    id: row.id, chapterId: row.chapter_id, itemId: row.item_id, kind: row.kind,
    mimeType: row.mime_type, durationMs: row.duration_ms, sizeBytes: row.size_bytes,
    createdAt: row.created_at, scriptVersion: row.script_version,
    transcript: row.transcript, transcribeStatus: row.transcribe_status,
    transcribeError: row.transcribe_error, compareStatus: row.compare_status,
    audioUrl: `/api/recordings/${row.id}/audio`,
    ...(row.kind === 'batch' ? {
      itemIds: parse(row.selected_item_ids),
      items: parse(row.selection_snapshot),
      comparison: parse(row.comparison_json, null),
    } : {}),
  };
}

function publicItem(row, recording, batchRecordingId = null) {
  return {
    id: row.id, seq: row.seq, text: row.display_text,
    displayText: row.display_text, compareText: row.compare_text,
    speaker: row.speaker, timestamp: row.source_time,
    comparedAt: row.compared_at, practiced: Boolean(recording || row.compared_at || batchRecordingId),
    passed: Boolean(row.passed), score: row.score,
    unmatchedWords: parse(row.unmatched_words), recognizedWords: parse(row.recognized_words),
    recording: publicRecording(recording),
    batchRecordingId,
    resultSource: row.result_recording_id && row.result_recording_kind
      ? { recordingId: row.result_recording_id, kind: row.result_recording_kind } : null,
  };
}

function publicLog(row) {
  const base = { id: row.id, type: row.type, createdAt: row.created_at, recordingId: row.recording_id,
    practiceMode: row.practice_mode ?? 'single' };
  return row.type === 'chapter'
    ? { ...base, chapterScore: row.chapter_score, passedCount: row.passed_count,
      totalCount: row.total_count, failedItemSeqs: parse(row.failed_item_seqs) }
    : { ...base, itemSeq: row.item_seq, itemText: row.item_text,
      itemSpeaker: row.item_speaker ?? '', itemTimestamp: row.item_timestamp ?? '',
      passed: Boolean(row.item_passed), score: row.item_score, unmatchedWords: parse(row.unmatched_words) };
}

export function createServices({ settings, db, dataDir, providers, events }) {
  const pending = new Set();
  const transcribing = new Set();
  const briefJobs = new Map();
  let closing = false;
  const emit = (chapterId, reason) => events.emit('chapter.changed', { chapterId, reason });
  const chapterRow = id => db.prepare('SELECT * FROM chapters WHERE id = ?').get(id);
  const recordingRow = id => db.prepare('SELECT * FROM recordings WHERE id = ?').get(id);
  const requireChapter = id => {
    const row = chapterRow(id);
    if (!row) throw new ServiceError(404, 'NOT_FOUND', 'Chapter not found.');
    return row;
  };
  const requireRecording = id => {
    const row = recordingRow(id);
    if (!row) throw new ServiceError(404, 'NOT_FOUND', 'Recording not found.');
    return row;
  };
  const itemRows = id => db.prepare(`SELECT s.*, r.kind AS result_recording_kind
    FROM sentence_items s LEFT JOIN recordings r ON r.id=s.result_recording_id
    WHERE s.chapter_id = ? ORDER BY s.seq`).all(id);
  const track = promise => {
    pending.add(promise);
    promise.finally(() => pending.delete(promise)).catch(() => {});
  };
  const checked = result => {
    if (!result.ok) throw new ServiceError(400, 'VALIDATION_ERROR', result.message, { field: result.field, rule: result.rule });
    return result.value;
  };
  const deleteFiles = async rows => {
    // A failed deletion leaves an unreferenced file for the startup sweep.
    for (const row of rows) await deleteRecordingFile(dataDir, row.file_name).catch(() => {});
  };
  const insertItems = (chapterId, items, timestamp) => {
    const statement = db.prepare(`INSERT INTO sentence_items
      (chapter_id, seq, display_text, compare_text, speaker, source_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const item of items) {
      statement.run(chapterId, item.seq, item.text, item.text, item.speaker, item.timestamp, timestamp);
    }
  };
  const content = (payload, inputMode) => {
    if (inputMode === 'pdf' || Object.hasOwn(payload, 'tasks')) {
      const items = checked(validateTasks(payload.tasks));
      return { script: checked(validateScript(tasksToScript(items))), items };
    }
    const script = checked(validateScript(payload.script));
    return { script, items: checked(validateTasks(parseTasks(script))) };
  };

  const chapters = {
    list() {
      return db.prepare(`SELECT c.id, c.title, c.input_mode, c.created_at,
        (SELECT COUNT(*) FROM sentence_items s WHERE s.chapter_id=c.id) AS item_count,
        (SELECT COUNT(*) FROM sentence_items s WHERE s.chapter_id=c.id AND s.passed=1) AS passed_count,
        (SELECT COUNT(*) FROM sentence_items s WHERE s.chapter_id=c.id AND
          (s.compared_at IS NOT NULL OR EXISTS
            (SELECT 1 FROM recordings r WHERE r.item_id=s.id AND r.kind='item') OR EXISTS
            (SELECT 1 FROM recording_tasks rt JOIN recordings r ON r.id=rt.recording_id
              WHERE rt.item_id=s.id AND r.script_version=c.script_version))) AS practiced_count,
        (SELECT chapter_score FROM comparison_results cr WHERE cr.chapter_id=c.id) AS chapter_score,
        NULLIF(MAX(
          COALESCE((SELECT MAX(created_at) FROM practice_log p WHERE p.chapter_id=c.id), ''),
          COALESCE((SELECT MAX(created_at) FROM recordings r WHERE r.chapter_id=c.id), '')
        ), '') AS last_practiced_at
        FROM chapters c ORDER BY (last_practiced_at IS NULL), last_practiced_at DESC, c.created_at DESC, c.id DESC`).all()
        .map(row => ({ id: row.id, title: row.title, createdAt: row.created_at,
          inputMode: row.input_mode, itemCount: row.item_count,
          practicedCount: row.practiced_count, passedCount: row.passed_count,
          chapterScore: row.chapter_score, lastPracticedAt: row.last_practiced_at }));
    },
    get(id) {
      const row = requireChapter(id);
      const recordings = db.prepare('SELECT * FROM recordings WHERE chapter_id = ?').all(id);
      const byItem = new Map(recordings.filter(recording => recording.kind === 'item').map(recording => [recording.item_id, recording]));
      const result = db.prepare('SELECT * FROM comparison_results WHERE chapter_id = ?').get(id);
      const batch = recordings.find(recording => recording.kind === 'batch');
      const batchIds = new Set(batch?.script_version === row.script_version ? parse(batch.selected_item_ids) : []);
      const items = itemRows(id).map(item => publicItem(item, byItem.get(item.id), batchIds.has(item.id) ? batch.id : null));
      const progress = {
        totalCount: items.length,
        practicedCount: items.filter(item => item.practiced).length,
        passedCount: items.filter(item => item.passed).length,
      };
      return {
        chapter: {
          id: row.id, title: row.title, script: row.script, scriptVersion: row.script_version,
          inputMode: row.input_mode, itemCount: progress.totalCount,
          autoTranscribe: Boolean(row.auto_transcribe),
          pdfSourceText: row.input_mode === 'pdf' ? row.pdf_source_text : null,
          practicedCount: progress.practicedCount, passedCount: progress.passedCount,
          createdAt: row.created_at, updatedAt: row.updated_at,
          briefSummary: row.brief_summary, briefKeywords: parse(row.brief_keywords),
          recognitionContext: formatRecognitionContext({ summary: row.brief_summary, keywords: parse(row.brief_keywords) }),
          briefStatus: row.brief_status, briefError: row.brief_error,
        },
        items, progress,
        chapterRecording: publicRecording(recordings.find(recording => recording.kind === 'chapter')),
        batchRecording: publicRecording(batch),
        comparison: result ? { chapterScore: result.chapter_score, passedCount: result.passed_count,
          totalCount: result.total_count, createdAt: result.created_at, recordingId: result.recording_id } : null,
        practiceLog: db.prepare('SELECT * FROM practice_log WHERE chapter_id = ? ORDER BY created_at DESC, id DESC').all(id).map(publicLog),
        apiKeyConfigured: settings.apiKeyConfigured,
      };
    },
    create(payload = {}) {
      const inputMode = payload.inputMode ?? 'custom';
      if (!['custom', 'pdf'].includes(inputMode)) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Choose PDF transcript or custom text.', { field: 'inputMode' });
      }
      const title = checked(validateTitle(payload.title));
      const { script, items } = content(payload, inputMode);
      let pdfSourceText = null;
      if (inputMode === 'pdf' && (Object.hasOwn(payload, 'sourceText') || Object.hasOwn(payload, 'extractionText'))) {
        const sourceText = Object.hasOwn(payload, 'sourceText') ? payload.sourceText : payload.extractionText;
        if (Object.hasOwn(payload, 'sourceText') && Object.hasOwn(payload, 'extractionText')
          && payload.sourceText !== payload.extractionText) {
          throw new ServiceError(400, 'VALIDATION_ERROR', 'Provide one consistent PDF source text.', { field: 'sourceText' });
        }
        const validated = validateScript(sourceText);
        if (!validated.ok) {
          throw new ServiceError(400, 'VALIDATION_ERROR', validated.message, { field: 'sourceText' });
        }
        // Keep the exact reviewed input, including layout and surrounding
        // whitespace; validateScript's normalized value is for task scripts.
        pdfSourceText = sourceText;
      }
      const suppliedContext = Object.hasOwn(payload, 'recognitionContext');
      let initialBrief;
      if (suppliedContext) {
        const validated = validateBrief({ recognitionContext: payload.recognitionContext });
        if (!validated.ok) throw new ServiceError(400, 'VALIDATION_ERROR', validated.message, { field: 'brief', rule: validated.rule });
        const safety = validateBriefSafety(validated.value, items);
        if (!safety.ok) throw new ServiceError(400, 'VALIDATION_ERROR', safety.message, { field: 'brief', rule: safety.rule });
        initialBrief = validated.value;
      }
      const timestamp = now();
      const id = db.transaction(() => {
        const { lastInsertRowid } = db.prepare(`INSERT INTO chapters
          (title, script, input_mode, pdf_source_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(title, script, inputMode, pdfSourceText, timestamp, timestamp);
        insertItems(lastInsertRowid, items, timestamp);
        if (initialBrief) {
          db.prepare(`UPDATE chapters SET brief_summary=?, brief_keywords=?, brief_status='done',
            brief_error=NULL WHERE id=?`).run(initialBrief.summary, JSON.stringify(initialBrief.keywords), lastInsertRowid);
        }
        return Number(lastInsertRowid);
      })();
      if (!suppliedContext) startBrief(id);
      emit(id, 'chapter');
      return chapters.get(id);
    },
    async update(id, payload = {}) {
      const current = requireChapter(id);
      const hasTitle = Object.hasOwn(payload, 'title');
      const hasScript = Object.hasOwn(payload, 'script');
      const hasTasks = Object.hasOwn(payload, 'tasks');
      const hasAutoTranscribe = Object.hasOwn(payload, 'autoTranscribe');
      if (!hasTitle && !hasScript && !hasTasks && !hasAutoTranscribe) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Provide a title, chapter content, or automatic transcription preference.');
      }
      if (hasAutoTranscribe && typeof payload.autoTranscribe !== 'boolean') {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Automatic transcription must be enabled or disabled.', { field: 'autoTranscribe' });
      }
      if (current.input_mode === 'pdf' && hasScript) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Edit the PDF chapter tasks instead of replacing its transcript text.', { field: 'tasks' });
      }
      if (current.input_mode === 'legacy' && hasTasks) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Rebuild this earlier chapter from its transcript text before editing paragraph tasks.', { field: 'script' });
      }
      if (hasTasks && hasScript) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Provide either paragraph tasks or transcript text, not both.', { field: 'tasks' });
      }
      const title = hasTitle ? checked(validateTitle(payload.title)) : undefined;
      const hasContent = hasScript || hasTasks;
      const inputMode = current.input_mode === 'legacy' && hasContent ? 'custom' : current.input_mode;
      const next = hasContent ? content(payload, inputMode) : null;
      const taskContent = items => items.map(item => ({
        text: item.text ?? item.display_text, speaker: item.speaker, timestamp: item.timestamp ?? item.source_time,
      }));
      const changed = Boolean(next && (inputMode !== current.input_mode || (hasTasks
        ? JSON.stringify(taskContent(next.items)) !== JSON.stringify(taskContent(itemRows(id)))
        : next.script !== current.script)));
      const oldFiles = changed ? db.prepare("SELECT * FROM recordings WHERE chapter_id = ? AND kind = 'item'").all(id) : [];
      db.transaction(() => {
        if (hasTitle) db.prepare('UPDATE chapters SET title=?, updated_at=? WHERE id=?').run(title, now(), id);
        if (hasAutoTranscribe && Number(payload.autoTranscribe) !== current.auto_transcribe) {
          db.prepare('UPDATE chapters SET auto_transcribe=?, updated_at=? WHERE id=?')
            .run(Number(payload.autoTranscribe), now(), id);
        }
        if (changed) {
          db.prepare(`UPDATE chapters SET script=?, input_mode=?, script_version=script_version+1,
            brief_status='idle', brief_error=NULL, updated_at=? WHERE id=?`).run(next.script, inputMode, now(), id);
          db.prepare('DELETE FROM comparison_results WHERE chapter_id=?').run(id);
          db.prepare('DELETE FROM sentence_items WHERE chapter_id=?').run(id);
          db.prepare("UPDATE recordings SET compare_status='stale' WHERE chapter_id=? AND kind IN ('chapter','batch')").run(id);
          insertItems(id, next.items, now());
        }
      })();
      if (changed) {
        startBrief(id);
        await deleteFiles(oldFiles);
      }
      emit(id, 'chapter');
      return chapters.get(id);
    },
    async remove(id) {
      requireChapter(id);
      const rows = db.prepare('SELECT * FROM recordings WHERE chapter_id=?').all(id);
      briefJobs.get(id)?.controller.abort();
      briefJobs.delete(id);
      db.transaction(() => db.prepare('DELETE FROM chapters WHERE id=?').run(id))();
      await deleteFiles(rows);
      emit(id, 'chapter');
    },
  };

  const briefs = {
    update(id, brief) {
      requireChapter(id);
      if (briefJobs.has(id)) throw new ServiceError(409, 'BUSY', 'The chapter brief is still being generated. Please wait before saving.');
      const result = validateBrief(brief);
      if (!result.ok) throw new ServiceError(400, 'VALIDATION_ERROR', result.message, { field: 'brief', rule: result.rule });
      const safety = validateBriefSafety(result.value, itemRows(id).map(item => item.compare_text));
      if (!safety.ok) throw new ServiceError(400, 'VALIDATION_ERROR', safety.message, { field: 'brief', rule: safety.rule });
      db.prepare(`UPDATE chapters SET brief_summary=?, brief_keywords=?, brief_status='done',
        brief_error=NULL, updated_at=? WHERE id=?`).run(result.value.summary, JSON.stringify(result.value.keywords), now(), id);
      emit(id, 'brief');
      return chapters.get(id);
    },
    regenerate(id) {
      requireChapter(id);
      if (briefJobs.has(id)) throw new ServiceError(409, 'BUSY', 'The chapter brief is still being generated.');
      if (!settings.apiKeyConfigured) throw new ServiceError(409, 'API_KEY_MISSING', 'Set OPENAI_API_KEY in .env, then restart the local server.');
      startBrief(id);
      return { briefStatus: 'generating' };
    },
  };

  function startBrief(id) {
    briefJobs.get(id)?.controller.abort();
    briefJobs.delete(id);
    const chapter = chapterRow(id);
    if (!chapter || closing) return;
    if (!settings.apiKeyConfigured) {
      db.prepare("UPDATE chapters SET brief_status='no_api_key', brief_error=NULL WHERE id=?").run(id);
      emit(id, 'brief');
      return;
    }
    const job = { scriptVersion: chapter.script_version, controller: new AbortController() };
    briefJobs.set(id, job);
    db.prepare("UPDATE chapters SET brief_status='generating', brief_error=NULL WHERE id=?").run(id);
    emit(id, 'brief');
    const promise = (async () => {
      try {
        const { rawText } = await providers.generateBrief({ settings, script: chapter.script, signal: job.controller.signal });
        const current = chapterRow(id);
        if (!current || current.script_version !== job.scriptVersion || briefJobs.get(id) !== job || closing) return;
        const result = sanitizeBrief(rawText);
        if (!result.ok) throw new Error('Invalid brief');
        const references = itemRows(id).map(item => item.compare_text);
        const rawSafety = validateBriefSafety(result.brief, references);
        if (!rawSafety.ok && rawSafety.rule !== 'keyword_not_in_source') throw new Error('Brief contains task text');
        const grounded = groundBriefKeyTerms(result.brief, references);
        if ((!grounded.summary.trim() && !grounded.keywords.length)
          || !validateBriefSafety(grounded, references).ok) throw new Error('Invalid grounded brief');
        const generatedLength = validateGeneratedRecognitionContext({
          sourceText: chapter.script, recognitionContext: formatRecognitionContext(grounded),
        });
        if (!generatedLength.ok) throw new ServiceError(502, 'GENERATED_CONTEXT_TOO_SHORT', generatedLength.message);
        db.transaction(() => db.prepare(`UPDATE chapters SET brief_summary=?, brief_keywords=?,
          brief_status='done', brief_error=NULL, updated_at=? WHERE id=?`)
          .run(grounded.summary, JSON.stringify(grounded.keywords), now(), id))();
      } catch (error) {
        const current = !closing && chapterRow(id);
        if (current && current.script_version === job.scriptVersion && briefJobs.get(id) === job) {
          db.prepare("UPDATE chapters SET brief_status='failed', brief_error=? WHERE id=?")
            .run(['auth', 'quota', 'network', 'other'].includes(error.category) ? error.category : 'other', id);
        }
      } finally {
        if (briefJobs.get(id) === job) {
          briefJobs.delete(id);
          if (!closing) emit(id, 'brief');
        }
      }
    })();
    track(promise);
  }

  function saveComparison(recording) {
    const chapter = requireChapter(recording.chapter_id);
    if (chapter.script_version !== recording.script_version) {
      db.prepare("UPDATE recordings SET compare_status='stale' WHERE id=?").run(recording.id);
      return;
    }
    const timestamp = now();
    try {
      db.transaction(() => {
        const update = db.prepare(`UPDATE sentence_items SET passed=?, score=?,
          unmatched_words=?, recognized_words=?, updated_at=?, compared_at=?,
          result_recording_id=? WHERE id=?`);
        const latestAttempt = db.prepare(`SELECT MAX(r.id) AS id FROM recordings r
          WHERE r.chapter_id=? AND r.script_version=? AND
            (r.kind='chapter' OR (r.kind='item' AND r.item_id=?) OR
              (r.kind='batch' AND EXISTS
                (SELECT 1 FROM recording_tasks rt WHERE rt.recording_id=r.id AND rt.item_id=?)))`);
        const updateCurrent = (result) => {
          // One task may be practiced both alone and in a batch. A slower
          // earlier request must not overwrite a later recorded attempt.
          const latest = latestAttempt.get(recording.chapter_id, recording.script_version, result.itemId, result.itemId);
          if (latest.id !== recording.id) return;
          update.run(result.passed ? 1 : 0, result.score, JSON.stringify(result.unmatchedWords),
            JSON.stringify(result.recognizedWords), timestamp, timestamp, recording.id, result.itemId);
        };
        const logItem = db.prepare(`INSERT INTO practice_log
          (chapter_id, type, practice_mode, created_at, recording_id, item_seq, item_text,
            item_speaker, item_timestamp, item_passed, item_score, unmatched_words)
          VALUES (?, 'item', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        if (recording.kind === 'chapter') {
          const items = itemRows(recording.chapter_id).map(row => publicItem(row));
          const comparison = compareChapter(items, recording.transcript);
          for (const result of comparison.items) {
            updateCurrent(result);
          }
          db.prepare(`INSERT INTO comparison_results
            (chapter_id, recording_id, chapter_score, passed_count, total_count, items_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chapter_id) DO UPDATE SET
            recording_id=excluded.recording_id, chapter_score=excluded.chapter_score,
            passed_count=excluded.passed_count, total_count=excluded.total_count,
            items_json=excluded.items_json, created_at=excluded.created_at`)
            .run(recording.chapter_id, recording.id, comparison.chapterScore, comparison.passedCount,
              comparison.totalCount, JSON.stringify(comparison.items), timestamp);
          const failed = comparison.items.filter(item => !item.passed)
            .map(result => items.find(item => item.id === result.itemId).seq);
          db.prepare(`INSERT INTO practice_log
            (chapter_id, type, created_at, recording_id, chapter_score, passed_count, total_count, failed_item_seqs)
            VALUES (?, 'chapter', ?, ?, ?, ?, ?, ?)`)
            .run(recording.chapter_id, timestamp, recording.id, comparison.chapterScore,
              comparison.passedCount, comparison.totalCount, JSON.stringify(failed));
        } else if (recording.kind === 'batch') {
          const selected = new Set(parse(recording.selected_item_ids));
          const items = itemRows(recording.chapter_id).filter(item => selected.has(item.id));
          if (items.length !== selected.size) {
            db.prepare("UPDATE recordings SET compare_status='stale' WHERE id=?").run(recording.id);
            return;
          }
          const comparison = compareChapter(items.map(item => publicItem(item)), recording.transcript);
          const result = { score: comparison.chapterScore, passedCount: comparison.passedCount,
            totalCount: comparison.totalCount, items: comparison.items };
          db.prepare('UPDATE recordings SET comparison_json=? WHERE id=?').run(JSON.stringify(result), recording.id);
          for (const matched of comparison.items) {
            const item = items.find(item => item.id === matched.itemId);
            updateCurrent(matched);
            logItem.run(recording.chapter_id, 'batch', timestamp, recording.id, item.seq, item.display_text,
              item.speaker, item.source_time, matched.passed ? 1 : 0, matched.score, JSON.stringify(matched.unmatchedWords));
          }
        } else {
          const item = db.prepare('SELECT * FROM sentence_items WHERE id=? AND chapter_id=?').get(recording.item_id, recording.chapter_id);
          if (!item) throw new Error('Practice item removed');
          const result = compareItem(publicItem(item), recording.transcript);
          updateCurrent(result);
          logItem.run(recording.chapter_id, 'single', timestamp, recording.id, item.seq, item.display_text,
            item.speaker, item.source_time, result.passed ? 1 : 0, result.score, JSON.stringify(result.unmatchedWords));
        }
        db.prepare("UPDATE recordings SET compare_status='compared' WHERE id=?").run(recording.id);
      })();
    } catch {
      db.prepare("UPDATE recordings SET compare_status='failed' WHERE id=?").run(recording.id);
    }
  }

  function startTranscription(id) {
    const recording = recordingRow(id);
    if (!recording || closing || transcribing.has(id)) return;
    if (!settings.apiKeyConfigured || recording.size_bytes > AUDIO_LIMIT) {
      db.prepare("UPDATE recordings SET transcribe_status='failed', transcribe_error=? WHERE id=?")
        .run(!settings.apiKeyConfigured ? 'auth' : 'too_large', id);
      emit(recording.chapter_id, 'transcription');
      return;
    }
    transcribing.add(id);
    db.prepare("UPDATE recordings SET transcribe_status='transcribing', transcribe_error=NULL WHERE id=?").run(id);
    const chapter = requireChapter(recording.chapter_id);
    const brief = recording.script_version !== chapter.script_version ? { summary: '', keywords: [] }
      : safeTranscriptionBrief(
        { summary: chapter.brief_summary, keywords: parse(chapter.brief_keywords) },
        itemRows(recording.chapter_id).map(item => item.compare_text),
      );
    emit(recording.chapter_id, 'transcription');
    const promise = (async () => {
      try {
        const audio = await readFile(path.join(dataDir, 'recordings', recording.file_name));
        if (!recordingRow(id) || closing) return;
        const { text } = await providers.transcribe({ settings, audio, mimeType: recording.mime_type, brief });
        if (!recordingRow(id) || closing) return;
        if (typeof text !== 'string') throw new Error('Invalid transcript');
        db.transaction(() => {
          db.prepare(`UPDATE recordings SET transcript=?, transcribed_at=?,
            transcribe_status='done', transcribe_error=NULL WHERE id=?`).run(text, now(), id);
          saveComparison(recordingRow(id));
        })();
      } catch (error) {
        if (!closing && recordingRow(id)) {
          db.prepare("UPDATE recordings SET transcribe_status='failed', transcribe_error=? WHERE id=?")
            .run(['auth', 'quota', 'network', 'other'].includes(error.category) ? error.category : 'other', id);
        }
      } finally {
        transcribing.delete(id);
        if (!closing) emit(recording.chapter_id, 'transcription');
      }
    })();
    track(promise);
  }

  const recordings = {
    get(id) { return publicRecording(requireRecording(id)); },
    async save({ chapterId, kind, itemId = null, itemIds = [], durationMs, mimeType, bytes }) {
      const chapter = requireChapter(chapterId);
      if (!['chapter', 'item', 'batch'].includes(kind)) throw new ServiceError(400, 'VALIDATION_ERROR', 'The recording kind must be chapter, item, or batch.');
      if (!['audio/webm', 'audio/mp4'].includes(mimeType)) throw new ServiceError(400, 'VALIDATION_ERROR', 'The recording format must be audio/webm or audio/mp4.');
      if (!Number.isInteger(durationMs) || durationMs < 1000 || durationMs > 1800000) {
        throw new ServiceError(400, 'VALIDATION_ERROR', 'Recordings must be between 1 second and 30 minutes long.', { field: 'durationMs' });
      }
      if (!bytes?.byteLength) throw new ServiceError(400, 'VALIDATION_ERROR', 'The recording is empty.');
      if (kind !== 'item') itemId = null;
      if (kind === 'item' && !db.prepare('SELECT id FROM sentence_items WHERE id=? AND chapter_id=?').get(itemId, chapterId)) {
        throw new ServiceError(404, 'NOT_FOUND', 'Practice task not found.');
      }
      let selectedItems = [];
      if (kind === 'batch') {
        if (!Array.isArray(itemIds) || itemIds.length < 2 || itemIds.length > 1000
          || itemIds.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(itemIds).size !== itemIds.length) {
          throw new ServiceError(400, 'VALIDATION_ERROR', 'Select at least two different tasks from this chapter, up to 1,000 tasks.', { field: 'itemIds' });
        }
        const selected = new Set(itemIds);
        selectedItems = itemRows(chapterId).filter(item => selected.has(item.id));
        if (selectedItems.length !== itemIds.length) {
          throw new ServiceError(400, 'VALIDATION_ERROR', 'Every selected task must still belong to this chapter. Refresh the task list and try again.', { field: 'itemIds' });
        }
        itemIds = selectedItems.map(item => item.id);
      }
      const fileName = `r_${randomUUID()}.${mimeType === 'audio/mp4' ? 'm4a' : 'webm'}`;
      let old;
      let id;
      let autoTranscribe = false;
      try {
        await writeRecordingFile(dataDir, fileName, bytes);
        id = db.transaction(() => {
          const current = requireChapter(chapterId);
          if (current.script_version !== chapter.script_version) throw new ServiceError(409, 'BUSY', 'The script has changed. Please record again using the current script.');
          autoTranscribe = Boolean(current.auto_transcribe);
          old = kind === 'item'
            ? db.prepare("SELECT * FROM recordings WHERE item_id=? AND kind='item'").get(itemId)
            : db.prepare("SELECT * FROM recordings WHERE chapter_id=? AND kind=?").get(chapterId, kind);
          if (old) db.prepare('DELETE FROM recordings WHERE id=?').run(old.id);
          const result = db.prepare(`INSERT INTO recordings
            (chapter_id, item_id, kind, file_name, mime_type, duration_ms, size_bytes, script_version,
              selected_item_ids, selection_snapshot, transcribe_status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(chapterId, itemId, kind, fileName, mimeType, durationMs, bytes.byteLength, chapter.script_version,
              JSON.stringify(kind === 'batch' ? itemIds : []),
              JSON.stringify(selectedItems.map(item => ({
                id: item.id, seq: item.seq, text: item.display_text, displayText: item.display_text,
                compareText: item.compare_text, speaker: item.speaker, timestamp: item.source_time,
              }))), autoTranscribe ? 'transcribing' : 'pending', now());
          const recordingId = Number(result.lastInsertRowid);
          if (kind === 'batch') {
            const link = db.prepare('INSERT INTO recording_tasks (recording_id, item_id, position) VALUES (?, ?, ?)');
            itemIds.forEach((selectedId, index) => link.run(recordingId, selectedId, index));
          }
          return recordingId;
        })();
      } catch (error) {
        await deleteRecordingFile(dataDir, fileName).catch(() => {});
        if (error instanceof ServiceError) throw error;
        throw new ServiceError(500, 'STORAGE_ERROR', 'The recording could not be saved. Check that the data/ directory is writable.');
      }
      if (autoTranscribe) startTranscription(id);
      // Capture this upload's acknowledgement before asynchronous cleanup:
      // another upload may legitimately replace this row while we delete files.
      const recording = publicRecording(recordingRow(id));
      if (old) await deleteFiles([old]);
      emit(chapterId, 'recording');
      return { recording, replacedRecordingId: old?.id ?? null };
    },
    retranscribe(id) {
      const recording = requireRecording(id);
      if (transcribing.has(id) || recording.transcribe_status === 'transcribing') throw new ServiceError(409, 'BUSY', 'This recording is being transcribed.');
      if (recording.size_bytes > AUDIO_LIMIT) throw new ServiceError(409, 'AUDIO_TOO_LARGE', 'The recording exceeds 25 MB and cannot be sent for transcription.', { sizeBytes: recording.size_bytes, limitBytes: AUDIO_LIMIT });
      if (!settings.apiKeyConfigured) throw new ServiceError(409, 'API_KEY_MISSING', 'Set OPENAI_API_KEY in .env, then restart the local server.');
      startTranscription(id);
      return { transcribeStatus: 'transcribing' };
    },
    audioPath(id) {
      const row = requireRecording(id);
      return { filePath: path.join(dataDir, 'recordings', row.file_name), mimeType: row.mime_type, sizeBytes: row.size_bytes };
    },
  };

  return {
    chapters, recordings, briefs,
    async awaitIdle() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
    close() {
      closing = true;
      for (const job of briefJobs.values()) job.controller.abort();
      briefJobs.clear();
    },
  };
}
