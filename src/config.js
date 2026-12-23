import { fileURLToPath } from 'node:url';

export const ENV_VARS = [
  'OPENAI_API_KEY', 'TRANSCRIBE_MODEL', 'TRANSCRIBE_URL',
  'CHAT_MODEL', 'CHAT_URL', 'PORT',
];

const defaults = {
  transcribeModel: 'gpt-transcribe',
  transcribeUrl: 'https://api.openai.com/v1/audio/transcriptions',
  chatModel: 'gpt-4o-mini',
  chatUrl: 'https://api.openai.com/v1/chat/completions',
};
const read = (env, key, fallback = '') => String(env[key] ?? '').trim() || fallback;

export function loadSettings(env = process.env, { dataDir = fileURLToPath(new URL('../data/', import.meta.url)) } = {}) {
  const errors = [];
  const settings = {
    apiKey: read(env, 'OPENAI_API_KEY') || null,
    apiKeyConfigured: Boolean(read(env, 'OPENAI_API_KEY')),
    transcribeModel: read(env, 'TRANSCRIBE_MODEL', defaults.transcribeModel),
    transcribeUrl: read(env, 'TRANSCRIBE_URL', defaults.transcribeUrl),
    chatModel: read(env, 'CHAT_MODEL', defaults.chatModel),
    chatUrl: read(env, 'CHAT_URL', defaults.chatUrl),
    port: Number(read(env, 'PORT', '3000')),
    dataDir,
  };
  for (const [variable, key] of [['TRANSCRIBE_URL', 'transcribeUrl'], ['CHAT_URL', 'chatUrl']]) {
    try {
      const url = new URL(settings[key]);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
    } catch {
      errors.push({ variable, message: 'Must be an http/https URL with a protocol and host, without embedded credentials.' });
    }
  }
  if (!/^\d+$/.test(read(env, 'PORT', '3000')) || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535) {
    errors.push({ variable: 'PORT', message: 'Must be an integer between 1 and 65535.' });
  }
  return errors.length ? { ok: false, errors } : { ok: true, settings };
}

export function publicSettings(settings) {
  const { apiKeyConfigured, transcribeModel, transcribeUrl, chatModel, chatUrl, port } = settings;
  return { apiKeyConfigured, transcribeModel, transcribeUrl, chatModel, chatUrl, port };
}
