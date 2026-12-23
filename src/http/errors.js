import { ProviderError, redactSecret } from '../providers/providerError.js';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    Object.assign(this, { status, code }, extra);
  }
}

export function errorHandler(settings) {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status ?? error.statusCode ?? 500;
    let code = error.code ?? 'INTERNAL_ERROR';
    let message = error.message ?? 'The local server encountered an error. Please try again.';
    if (error instanceof ProviderError) {
      status = 502;
      code = 'PROVIDER_ERROR';
      const messages = {
        auth: 'The API key is invalid or lacks permission. Check OPENAI_API_KEY in .env, then restart the local server.',
        quota: 'The API quota is exhausted or requests are too frequent. Check your API account, then try again.',
        network: 'The network is unavailable or the service timed out. Check your connection, then try again.',
        other: 'The service returned an unexpected response. Please try again.',
      };
      // Use local trusted messages, never arbitrary model text or renderer stderr.
      const pdfMessages = {
        no_text: 'No spoken transcript was found in this PDF. Try another transcript PDF.',
        page_limit: 'The PDF service could not process this many pages. Split the PDF into smaller files.',
        pdf_invalid: 'The PDF could not be read. Choose a valid, unlocked PDF and try again.',
        pdf_context_invalid: 'The generated recognition context was invalid or too close to the transcript. Your extracted text is still available. Click Send to try again.',
        pdf_context_too_short: 'The generated recognition context was too short for this transcript. Your extracted text is still available. Click Send to try again.',
        pdf_page_limit: 'PDF files must contain between 1 and 100 pages. Split the PDF into smaller files.',
        pdf_render: 'The PDF pages could not be prepared. Check the PDF and try again. If this continues, rerun the Finch setup script.',
        pdf_timeout: 'Processing the PDF took too long. Try a smaller PDF or try again later.',
        pdf_incomplete: 'Some PDF pages or dialogue could not be fully processed. No partial task list was accepted. Try uploading the PDF again.',
        pdf_truncated: 'The PDF service returned a shortened result. No partial task list was accepted. Try a smaller PDF.',
        pdf_too_long: 'The extracted transcript exceeds 50,000 characters. Split the PDF into smaller files.',
        text_invalid: 'The service could not structure this text. Review the full text and click Send to try again.',
        text_no_text: 'No practice text was returned. Review the full text and click Send to try again.',
        text_incomplete: 'The service did not preserve every paragraph, label, or word. No partial task list was accepted. Review the text and click Send to try again.',
        text_context_invalid: 'The generated recognition context was invalid or too close to the transcript. Your source text is still available. Click Send to try again.',
        text_context_too_short: 'The generated recognition context was too short for this transcript. Your source text is still available. Click Send to try again.',
        text_timeout: 'Processing the text took too long. Your source text is still available. Click Send to try again.',
        text_truncated: 'The service returned a shortened result. No partial task list was accepted. Try a shorter text.',
        text_too_long: 'The practice text, including task labels, must not exceed 50,000 characters.',
      };
      message = ['auth', 'quota'].includes(error.category) ? messages[error.category]
        : pdfMessages[error.hint] ?? messages[error.category] ?? messages.other;
    } else if (error.code === 'LIMIT_FILE_SIZE') {
      status = 400; code = 'VALIDATION_ERROR'; message = 'PDF files must not exceed 32 MB.'; error.limit = 'size';
    } else if (error.name === 'MulterError') {
      status = 400; code = 'VALIDATION_ERROR'; message = 'Upload one PDF file using the file field.';
    } else if (error.type === 'entity.too.large') {
      status = 400; code = 'VALIDATION_ERROR'; message = 'The request is too large. Use a shorter recording or script.';
    } else if (error.type === 'entity.parse.failed') {
      status = 400; code = 'VALIDATION_ERROR'; message = 'The JSON request is invalid.';
    } else if (status >= 500 && !['STORAGE_ERROR', 'PROVIDER_ERROR'].includes(code)) {
      status = 500; code = 'INTERNAL_ERROR'; message = 'The local server encountered an error. Check the terminal, then try again.';
      console.error(redactSecret(error.stack ?? error, settings.apiKey));
    }
    const detail = { code, message };
    for (const key of ['field', 'rule', 'limit', 'category', 'hint', 'sizeBytes', 'limitBytes']) {
      if (error[key] !== undefined) detail[key] = error[key];
    }
    res.status(status).type('json').send(redactSecret(JSON.stringify({ error: detail }), settings.apiKey));
  };
}
