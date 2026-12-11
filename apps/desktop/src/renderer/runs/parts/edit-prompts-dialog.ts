import { MAX_PROMPT_NAME_CHARS, type SavedPrompt } from '@ariadne/contracts';
import { deleteButton } from '../../armed-button.ts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import { promptGroups } from '../state/saved-prompts.ts';
import type { RunsContext } from './context.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface EditPromptsDialog {
  readonly element: HTMLElement;
  open(opener: HTMLElement): void;
  /** The prompts changed: redraws, once the user has left a name. */
  render(): void;
  close(): void;
}

type DialogContext = Pick<RunsContext, 'api' | 'projects'> & {
  readonly prompts: () => readonly SavedPrompt[];
};

/** Edit prompts: renames and deletes saved prompts, by project. */
export function createEditPromptsDialog(
  context: DialogContext,
): EditPromptsDialog {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'edit-prompts-title',
    textContent: 'Edit prompts',
    tabIndex: -1,
  });
  const list = el('div', { className: 'edit-prompts-list' });
  const status = el('p', { className: 'edit-prompts-problem' });
  status.setAttribute('role', 'alert');
  const element = modalDialog(
    title.id,
    title,
    list,
    status,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Done', () => close()),
    ),
  );
  element.firstElementChild?.classList.add('edit-prompts');
  let opener: HTMLElement | undefined;
  /** Each open and close drops it, so a late answer is ignored. */
  const openings = latestAnswer();
  /** The list changed while the user was in it: redraw on leaving. */
  let renderLater = false;

  function draw(): void {
    const groups = promptGroups(context.prompts(), context.projects());
    list.replaceChildren(
      ...(groups.length
        ? groups.map((group) =>
            el(
              'section',
              { className: 'edit-prompts-group' },
              el('h3', { textContent: group.name }),
              el(
                'ul',
                {},
                ...group.prompts.map((prompt) => promptRow(prompt, rowActions)),
              ),
            ),
          )
        : [el('p', { className: 'hint', textContent: 'No saved prompts.' })]),
    );
  }

  const rowActions: RowActions = {
    rename(prompt, name, refused) {
      status.textContent = '';
      const mine = openings.last();
      context.api
        .call('prompts.rename', { id: prompt.id, name })
        .catch((error: unknown) => {
          if (mine.stale()) return;
          refused();
          status.textContent = errorText(error);
        });
    },
    remove(prompt) {
      status.textContent = '';
      const mine = openings.last();
      // The row goes once the host says the list changed; focus stays near.
      title.focus();
      context.api
        .call('prompts.delete', { id: prompt.id })
        .catch((error: unknown) => {
          if (!mine.stale()) status.textContent = errorText(error);
        });
    },
  };

  function close(): void {
    openings.drop();
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    list.replaceChildren();
    opener?.focus();
  }

  list.addEventListener('focusout', (event) => {
    if (!renderLater || list.contains(event.relatedTarget as Node | null))
      return;
    renderLater = false;
    draw();
  });
  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element,
    open(from) {
      openings.drop();
      opener = from;
      status.textContent = '';
      renderLater = false;
      draw();
      element.hidden = false;
      setOthersInert(element, true);
      title.focus();
    },
    render() {
      if (element.hidden) return;
      // Never under the user: a name being typed or a Delete being armed.
      if (list.contains(document.activeElement)) renderLater = true;
      else draw();
    },
    close,
  };
}

interface RowActions {
  /** `refused` puts the name before back. */
  rename(prompt: SavedPrompt, name: string, refused: () => void): void;
  remove(prompt: SavedPrompt): void;
}

/** A prompt's row: its name to edit, its first words and Delete. */
function promptRow(prompt: SavedPrompt, actions: RowActions): HTMLElement {
  const input = el('input', {
    className: 'field small edit-prompt-name',
    value: prompt.name,
    maxLength: MAX_PROMPT_NAME_CHARS,
  });
  input.dataset.saved = prompt.name;
  input.setAttribute('aria-label', `Name of ${prompt.name}`);
  const save = () => {
    const before = input.dataset.saved ?? prompt.name;
    const name = input.value.trim();
    if (!name) input.value = before;
    else if (name !== before) {
      input.dataset.saved = name;
      actions.rename(prompt, name, () => {
        // Only over the refused name: never over newer typing.
        if (input.value.trim() === name) input.value = before;
        if (input.dataset.saved === name) input.dataset.saved = before;
      });
    }
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      save();
    }
    if (event.key === 'Escape' && input.value !== input.dataset.saved) {
      event.preventDefault();
      event.stopPropagation();
      input.value = input.dataset.saved ?? prompt.name;
    }
  });
  return el(
    'li',
    { className: 'edit-prompt-row' },
    input,
    el('span', {
      className: 'edit-prompt-text',
      textContent: prompt.prompt,
      title: prompt.prompt,
    }),
    deleteButton(prompt.name, () => actions.remove(prompt)),
  );
}
