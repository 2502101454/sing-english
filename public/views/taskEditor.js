import { escapeHtml as e } from '../lib/utils.js';
import { taskLabel } from '../lib/tasks.js';

export function taskEditor(tasks = [], scope = 'pdf', disabled = false) {
  return `<div class="task-review"><div class="section-heading"><h2>Review paragraph tasks <span class="count-pill">${tasks.length}</span></h2></div><p class="field-hint">Check the original wording, speaker, time, and paragraph boundaries before saving. Speaker and time labels are not part of the text you read.</p>
    ${tasks.map((item, index) => `<fieldset class="task-editor" ${disabled ? 'disabled' : ''}><legend>${e(taskLabel({ ...item, seq: index + 1 }))}</legend><div class="task-editor-labels">
      <label class="field"><span class="field-label">Speaker <span>Optional</span></span><input id="${scope}-speaker-${index}" type="text" maxlength="80" data-task-scope="${scope}" data-task-index="${index}" data-task-field="speaker" value="${e(item.speaker)}" aria-label="Task ${index + 1} speaker"></label>
      <label class="field"><span class="field-label">Original time <span>Optional</span></span><input id="${scope}-timestamp-${index}" type="text" maxlength="80" data-task-scope="${scope}" data-task-index="${index}" data-task-field="timestamp" value="${e(item.timestamp)}" aria-label="Task ${index + 1} original time"></label></div>
      <label class="field"><span class="field-label">Spoken paragraph</span><textarea id="${scope}-text-${index}" data-task-scope="${scope}" data-task-index="${index}" data-task-field="text" maxlength="50000" required aria-label="Task ${index + 1} spoken paragraph">${e(item.text ?? item.displayText)}</textarea></label>
      <div class="task-editor-actions"><button type="button" class="quiet small" data-action="task-add" data-task-scope="${scope}" data-task-index="${index}">Add paragraph after</button><button type="button" class="quiet small" data-action="task-remove" data-task-scope="${scope}" data-task-index="${index}" ${tasks.length < 2 ? 'disabled' : ''}>Remove task</button></div></fieldset>`).join('')}</div>`;
}
export function taskPreview(tasks = []) {
  return `<div class="task-preview" id="custom-task-preview" aria-live="polite"><h2>Task preview <span class="count-pill">${tasks.length}</span></h2>${tasks.length ? `<ol>${tasks.map((item) => `<li><strong>${e(taskLabel(item))}</strong><p>${e(item.text ?? item.displayText)}</p></li>`).join('')}</ol>` : '<p class="muted small-text">Your paragraph tasks will appear here as you type.</p>'}</div>`;
}
