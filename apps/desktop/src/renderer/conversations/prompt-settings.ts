import type { AssistantPrompt } from '@ariadne/contracts';
import { assistantValue } from './state/assistant-choice.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { holdRedraws } from '../hold-redraws.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import { editPrompt } from './parts/prompt-dialog.ts';
import { promptLibrary, type PromptLibrary } from './prompt-library.ts';

export function promptSettings(
  root: HTMLElement,
  {
    api,
    onError,
    connected,
  }: Pick<SettingsContext, 'api' | 'onError' | 'connected'>,
) {
  const library = promptLibrary(api);
  let close: (() => void) | undefined;
  const add = button(
    'Add prompt',
    () => {
      close = editPrompt(library, add);
    },
    { id: 'add-assistant-prompt', className: 'small' },
  );
  const status = el('p', { className: 'hint', role: 'status' });
  const retry = button('Try again', () => library.load(), {
    className: 'small',
  });
  const rows = el('div');
  const held = holdRedraws(rows, draw);
  let drawn: readonly AssistantPrompt[] | undefined;
  root.append(
    el(
      'div',
      { className: 'assistant-prompt-row' },
      el('h3', { className: 'ai-subs-title', textContent: 'Saved prompts' }),
      add,
    ),
    el('p', {
      className: 'hint',
      textContent:
        'Type / in a question box to insert a prompt. On a page, use Ctrl+K to run it.',
    }),
    status,
    retry,
    rows,
  );

  function row(prompt: AssistantPrompt, index: number) {
    const { id, revision, name, text } = prompt;
    const edit = button(
      'Edit',
      () => {
        close = editPrompt(library, edit, prompt);
      },
      { className: 'quiet small' },
    );
    const move = (step: 1 | -1) =>
      button(
        step === 1 ? 'Down' : 'Up',
        () => {
          void library
            .change({ kind: 'move', id, revision, step })
            .catch(onError);
        },
        { className: 'quiet small', disabled: !library.items[index + step] },
      );
    const remove = button(
      'Delete',
      () => {
        void library
          .change({ kind: 'delete', id, revision })
          .then(() => {
            library.showNotice?.(`Deleted the prompt “${name}”.`, {
              label: 'Undo',
              run: () =>
                void library
                  .change({ kind: 'add', name, text, ai: prompt.ai, at: index })
                  .catch(onError),
            });
          })
          .catch(onError);
      },
      { className: 'quiet small' },
    );
    const actions = [edit, move(-1), move(1), remove];
    for (const action of actions) {
      action.dataset.focusKey = `${id}-${action.textContent}`;
      action.dataset.promptId = id;
      action.setAttribute('aria-label', `${action.textContent} ${name}`);
    }
    return el(
      'div',
      { className: 'assistant-prompt-row' },
      summary(library, prompt),
      el('div', { className: 'assistant-prompt-actions' }, ...actions),
    );
  }

  function draw(): void {
    status.textContent =
      library.status || (library.items.length ? '' : 'No saved prompts yet.');
    status.hidden = !status.textContent;
    retry.hidden = !library.failed;
    add.disabled = !connected();
    if (held() || drawn === library.items) return;
    const active = document.activeElement;
    const id =
      active instanceof HTMLElement && rows.contains(active)
        ? active.dataset.promptId
        : undefined;
    drawn = library.items;
    keepingFocus(rows, () => rows.replaceChildren(...library.items.map(row)));
    if (id && !rows.contains(document.activeElement))
      (
        rows.querySelector<HTMLElement>(`[data-focus-key="${id}-Edit"]`) ?? add
      ).focus();
  }
  library.onChange(draw);
  draw();
  return { hide: () => close?.() };
}

function summary(library: PromptLibrary, prompt: AssistantPrompt) {
  const { name, text, ai } = prompt;
  const copy = el(
    'div',
    { className: 'assistant-prompt-copy' },
    el('strong', { textContent: name }),
  );
  if (ai) {
    const value = assistantValue(ai);
    const choice = library.models().find((c) => c.value === value);
    copy.append(
      el('span', {
        className: 'hint',
        textContent: ' · ' + (choice?.shown ?? choice?.text ?? value),
      }),
    );
  }
  copy.append(el('p', { className: 'hint', textContent: text }));
  return copy;
}
