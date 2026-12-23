export const MAX_SCRIPT_CHARACTERS = 50_000;
export const MAX_PDF_BYTES = 32 * 1024 * 1024;

function failure(field, message) {
  return { ok: false, code: 'VALIDATION_ERROR', field, message };
}

export function validateTitle(raw) {
  if (typeof raw !== 'string') return failure('title', 'The title must contain 1 to 100 characters.');
  const value = raw.trim();
  return value.length >= 1 && value.length <= 100
    ? { ok: true, value }
    : failure('title', 'The title must contain 1 to 100 characters.');
}

export function validateScript(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return failure('script', 'Enter an English script.');
  if (raw.length > MAX_SCRIPT_CHARACTERS) return failure('script', 'The script must not exceed 50,000 characters.');
  return { ok: true, value: raw.trim() };
}

export function validatePdfUpload({ originalName, mimeType, sizeBytes }) {
  if (typeof originalName !== 'string' || !originalName.toLowerCase().endsWith('.pdf')) {
    return { ok: false, limit: 'extension', message: 'Only .pdf files are supported (up to 32 MB and 100 pages).' };
  }
  if (mimeType !== 'application/pdf') {
    return { ok: false, limit: 'contentType', message: 'The file type must be application/pdf (up to 32 MB and 100 pages).' };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > MAX_PDF_BYTES) {
    return { ok: false, limit: 'size', message: 'PDF files must not exceed 32 MB or 100 pages.' };
  }
  return { ok: true };
}
