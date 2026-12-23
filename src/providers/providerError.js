export function redactSecret(text, apiKey) {
  return apiKey ? String(text).split(apiKey).join('***') : String(text);
}

export class ProviderError extends Error {
  constructor(category = 'other', { status, hint, message = 'The speech or text service returned an unexpected response.' } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.category = category;
    this.status = status;
    this.hint = hint;
    this.code = 'PROVIDER_ERROR';
  }
}

export function classify(error, message = '') {
  if (error instanceof ProviderError) return error;
  const status = error?.status;
  let category = 'other';
  if (status === 401 || status === 403) category = 'auth';
  else if (status === 429) category = 'quota';
  else if (error instanceof TypeError || ['AbortError', 'TimeoutError'].includes(error?.name)) category = 'network';
  let hint;
  if (status === 400 && /prompt/i.test(message) && /too long|length|token|limit|exceed/i.test(message)) hint = 'prompt_too_long';
  if (status === 400 && /page/i.test(message)) hint = 'page_limit';
  return new ProviderError(category, { status, hint });
}

export async function postProvider({
  settings, url, body, json = false, fetch: fetchImpl = globalThis.fetch, signal, timeoutMs = 60_000,
}) {
  if (!settings.apiKeyConfigured || !settings.apiKey) throw new ProviderError('auth');
  if (signal?.aborted) throw new ProviderError('network');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings.apiKey}`,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
      },
      body: json ? JSON.stringify(body) : body,
      redirect: 'error',
      signal: controller.signal,
    });
    const raw = redactSecret(await response.text(), settings.apiKey);
    if (!response.ok) throw classify({ status: response.status }, raw);
    try {
      return JSON.parse(raw);
    } catch {
      throw new ProviderError('other');
    }
  } catch (error) {
    throw classify(error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
