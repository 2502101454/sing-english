import { escapeHtml as e } from '../lib/utils.js';
export function render(state) {
  const settings = state.settings;
  return `<section class="form-page"><a class="back-link" href="#/">← My chapters</a><div class="eyebrow">LOCAL & PERSONAL</div><h1>Your local settings.</h1><p class="muted">The local server reads your settings. Your API key stays on your computer.</p><div class="panel form-panel"><h2>Active configuration</h2><table class="settings-table"><tbody>${[
    ['API Key', settings.apiKeyConfigured ? '<span class="status-badge">Configured</span>' : '<span class="status-badge wait">Not configured</span>'],
    ['Transcription model', e(settings.transcribeModel)],
    ['Transcription endpoint', e(settings.transcribeUrl)],
    ['Chat model', e(settings.chatModel)],
    ['Chat endpoint', e(settings.chatUrl)],
    ['Local server port', e(settings.port)],
  ].map(([key, value]) => `<tr><th scope="row">${key}</th><td>${value}</td></tr>`).join('')}</tbody></table><div class="note-divider"><p>To change your settings, edit <code>.env</code> in the project folder and restart the local server. See section (e), “Environment configuration,” in <code>docs/SETUP.md</code>.</p></div></div><div class="panel"><h2>Your data lives here</h2><p class="muted small-text">Chapters and practice history: <code>data/trainer.sqlite</code><br>Recording files: <code>data/recordings/</code></p><p class="muted small-text" style="margin-bottom:0">Transcription, brief generation, and PDF extraction use the configured AI service. Everything else runs locally.</p></div></section>`;
}
