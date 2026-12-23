import { postProvider, ProviderError } from './providerError.js';
import { limitBrief } from '../core/briefText.js';

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function buildTranscriptionForm({ settings, audio, mimeType, brief = { summary: '', keywords: [] }, omitPrompt = false }) {
  brief = limitBrief(brief);
  const form = new FormData();
  form.append('file', new Blob([audio], { type: mimeType }), mimeType.startsWith('audio/mp4') ? 'recording.m4a' : 'recording.webm');
  form.append('model', settings.transcribeModel);
  // Legacy models still accept only the singular field; never send both forms.
  const legacy = ['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe'].includes(settings.transcribeModel);
  form.append(legacy ? 'language' : 'languages[]', 'en');
  if (brief.summary && !omitPrompt) form.append('prompt', brief.summary);
  if (!legacy) for (const keyword of brief.keywords ?? []) form.append('keywords[]', keyword);
  return form;
}

export async function transcribe(args) {
  if (args.audio.byteLength > MAX_AUDIO_BYTES) throw new ProviderError('other', { message: 'The audio exceeds 25 MB.' });
  async function send(omitPrompt = false) {
    const result = await postProvider({
      ...args, url: args.settings.transcribeUrl,
      body: buildTranscriptionForm({ ...args, omitPrompt }),
    });
    if (typeof result.text !== 'string') throw new ProviderError('other');
    return { text: result.text.trim() };
  }
  try {
    return await send();
  } catch (error) {
    if (error.hint === 'prompt_too_long' && args.brief?.summary) return send(true);
    throw error;
  }
}
