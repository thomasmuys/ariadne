import { AGENTS_FILE, type InstructionsFileSave } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { modalDialog, setOthersInert } from '../modal.ts';

/** What the user chose in the dialog, or undefined for Cancel. */
export interface SaveChoice {
  /** Then use the repository's file only: chats and runs stop getting the page. */
  fileOnly: boolean;
}

/** What the dialog says the save does to the file. */
export function saveText({ path, how }: InstructionsFileSave): string {
  switch (how) {
    case 'create':
      return `Ariadne makes ${path} with the project’s instructions.`;
    case 'add':
      return `Ariadne adds the project’s instructions at the end of ${path}, under “Project instructions”. The rest of the file stays as it is.`;
    case 'replace':
      return `Ariadne replaces the instructions it saved in ${path} before. The rest of the file stays as it is.`;
  }
}

/**
 * Asks before writing the project's instructions into a repository's
 * AGENTS.md: where they go and how, and whether to use the file only from
 * then on. Resolves with the choice, or undefined when cancelled; the
 * keyboard goes back to `opener` either way.
 */
export function askSaveAgentsFile(
  save: InstructionsFileSave,
  opener: HTMLElement,
): Promise<SaveChoice | undefined> {
  const title = el('h2', {
    className: 'dialog-title',
    textContent: `Save instructions as ${AGENTS_FILE}`,
  });
  title.id = 'save-agents-title';
  const message = el('p', { textContent: saveText(save) });
  const review = el('p', {
    className: 'hint',
    textContent:
      'The change is left uncommitted, for you to review and commit in Git. Undo puts the file back.',
  });
  const only = el('input', { type: 'checkbox', checked: true });
  only.id = 'save-agents-file-only';
  const onlyRow = el(
    'label',
    { className: 'setting-check', htmlFor: only.id },
    only,
    'Then use the repository’s file only: chats follow it, and the Instructions page is no longer sent',
  );
  const cancel = button('Cancel', () => close(undefined));
  const confirm = button('Save', () => close({ fileOnly: only.checked }), {
    className: 'primary',
  });
  const backdrop = modalDialog(
    title.id,
    title,
    message,
    review,
    onlyRow,
    el('div', { className: 'dialog-actions' }, cancel, confirm),
  );
  backdrop.firstElementChild?.setAttribute(
    'aria-describedby',
    'save-agents-text',
  );
  message.id = 'save-agents-text';

  let settle: (choice: SaveChoice | undefined) => void = () => {};
  function close(choice: SaveChoice | undefined): void {
    setOthersInert(backdrop, false);
    backdrop.remove();
    if (opener.isConnected) opener.focus();
    settle(choice);
  }
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(undefined);
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close(undefined);
  });

  document.body.append(backdrop);
  backdrop.hidden = false;
  setOthersInert(backdrop, true);
  confirm.focus();
  return new Promise((resolve) => {
    settle = resolve;
  });
}
