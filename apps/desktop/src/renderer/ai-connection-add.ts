import {
  CONNECTION_DEFAULT_NAMES,
  ConnectionName,
  FolderHarness,
  MAX_CONNECTION_NAME_CHARS,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { addConnection } from './connection-names.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import { createPicker } from './picker/picker.ts';

/**
 * Settings › AI › Connections' form to add a connection: another sign-in
 * of Claude Code, Codex or Gemini CLI, such as a work account beside a
 * personal one. Ariadne makes a sign-in folder for it, or uses one the
 * user already has (`~/.claude-work`). The new connection's row then says
 * how to sign it in.
 */
export function createAddConnection(
  api: Pick<AriadneBridge, 'call'>,
): HTMLElement {
  const open = el('button', {
    type: 'button',
    className: 'small',
    id: 'ai-add-connection',
    textContent: 'Add connection…',
  });
  open.dataset['key'] = 'add-connection';
  const tool = createPicker({ className: 'field ai-add-tool' });
  tool.setChoices(
    FolderHarness.options.map((harness) => ({
      value: harness,
      text: CONNECTION_DEFAULT_NAMES[harness],
    })),
  );
  tool.id = 'ai-add-tool';
  const name = el('input', {
    type: 'text',
    className: 'field',
    id: 'ai-add-name',
    maxLength: MAX_CONNECTION_NAME_CHARS,
    placeholder: 'Work',
  });
  const folder = el('input', {
    type: 'text',
    className: 'field',
    id: 'ai-add-folder',
    placeholder: 'Leave empty: Ariadne makes one',
  });
  folder.setAttribute('aria-describedby', 'ai-add-folder-hint');
  const add = el('button', {
    type: 'submit',
    className: 'primary small',
    textContent: 'Add',
  });
  const cancel = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Cancel',
  });
  const said = el('p', { className: 'ai-sub-rename-error' });
  said.setAttribute('role', 'status');
  const form = el(
    'form',
    { className: 'ai-add', hidden: true },
    field('Tool', tool),
    field('Name', name),
    field('Sign-in folder', folder),
    el('p', {
      className: 'hint',
      id: 'ai-add-folder-hint',
      textContent:
        'To use a folder you already sign in from, such as ~/.claude-work, give its full path. Antigravity CLI and Copilot CLI keep one sign-in per computer, so they have no second connection.',
    }),
    el('div', { className: 'ai-add-actions' }, add, cancel),
    said,
  );
  /** True while an add is on its way, so a second press sends nothing. */
  let adding = false;

  function show(shown: boolean): void {
    form.hidden = !shown;
    open.hidden = shown;
    said.textContent = '';
    if (shown) name.focus();
    else open.focus();
  }

  open.addEventListener('click', () => show(true));
  cancel.addEventListener('click', () => show(false));
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') show(false);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (adding) return;
    const typed = ConnectionName.safeParse(name.value);
    if (!typed.success || !typed.data) {
      said.textContent = 'Give it a name, such as Work.';
      name.focus();
      return;
    }
    adding = true;
    add.setAttribute('aria-disabled', 'true');
    const path = folder.value.trim();
    addConnection(api, {
      harness: FolderHarness.parse(tool.value),
      name: typed.data,
      ...(path ? { folder: path } : {}),
    })
      .then(
        () => {
          name.value = '';
          folder.value = '';
          show(false);
        },
        (error: unknown) => {
          said.textContent = errorText(error);
        },
      )
      .finally(() => {
        adding = false;
        add.setAttribute('aria-disabled', 'false');
      });
  });

  return el('div', { className: 'ai-add-part' }, open, form);
}

function field(label: string, control: HTMLElement): HTMLElement {
  return el(
    'div',
    { className: 'ai-add-field' },
    el('label', { htmlFor: control.id, textContent: label }),
    control,
  );
}
