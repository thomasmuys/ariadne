import {
  LeftOutRule,
  type FolderSearchFolder,
  type GeneratedFolder,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';

/** What a linked folder's Left out part can change. */
export interface LeftOutActions {
  /** Whether the host can be asked: every control is off without it. */
  live: boolean;
  /** Adds a folder or pattern, or takes one away. */
  setRule(rule: string, leftOut: boolean): void;
  /** Searches a generated folder after all, or leaves it out again. */
  setGeneratedSearch(within: string, searched: boolean): void;
}

/** A generated folder's switch: ticked, it is searched after all. */
function generatedRow(
  folder: string,
  found: GeneratedFolder,
  actions: LeftOutActions,
): HTMLLIElement {
  const box = el('input', {
    type: 'checkbox',
    checked: found.searched,
    disabled: !actions.live,
  });
  box.dataset.focusKey = `generated:${folder}:${found.within}`;
  box.setAttribute('aria-label', `Search ${found.within} after all`);
  box.addEventListener('change', () => {
    actions.setGeneratedSearch(found.within, box.checked);
  });
  return el(
    'li',
    {},
    el(
      'label',
      { className: 'setting-check' },
      box,
      el('code', { textContent: found.within }),
      el('span', {
        className: 'left-out-kind',
        textContent: `${found.project}${found.searched ? ', searched' : ''}`,
      }),
    ),
  );
}

/** One of the user's own rules, with Remove. */
function ruleRow(
  folder: string,
  rule: string,
  actions: LeftOutActions,
): HTMLLIElement {
  const remove = button('Remove', () => actions.setRule(rule, false), {
    className: 'quiet small',
  });
  remove.disabled = !actions.live;
  remove.dataset.focusKey = `rule:${folder}:${rule}`;
  remove.setAttribute('aria-label', `Search ${rule} again`);
  return el(
    'li',
    { className: 'left-out-rule' },
    el('code', { textContent: rule }),
    remove,
  );
}

/**
 * The field that adds a folder or pattern. It marks itself typed while it
 * holds text, so the list is not redrawn under it.
 */
function addField(folder: string, actions: LeftOutActions): HTMLFormElement {
  const input = el('input', {
    type: 'text',
    className: 'field small',
    placeholder: 'Folder or pattern, like Assets/ThirdParty/ or *.meta',
    disabled: !actions.live,
  });
  input.dataset.focusKey = `add-rule:${folder}`;
  input.setAttribute('aria-label', `Leave out of ${folder}`);
  const error = el('p', { className: 'left-out-error', hidden: true });
  error.setAttribute('role', 'alert');
  input.addEventListener('input', () => {
    input.dataset.typed = String(input.value !== '');
    error.hidden = true;
  });
  const add = el('button', {
    type: 'submit',
    className: 'small',
    textContent: 'Leave out',
    disabled: !actions.live,
  });
  add.dataset.focusKey = `add-rule-button:${folder}`;
  const form = el('form', { className: 'left-out-add' }, input, add, error);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const parsed = LeftOutRule.safeParse(input.value);
    if (!parsed.success) {
      error.textContent =
        parsed.error.issues[0]?.message ?? 'That can’t be left out.';
      error.hidden = input.value.trim() === '';
      return;
    }
    input.value = '';
    input.dataset.typed = 'false';
    actions.setRule(parsed.data, true);
  });
  return form;
}

/**
 * What a linked folder leaves out of search: the generated folders found
 * in it, each with a switch to search it after all, and the user's own
 * folders and patterns, with a field to add one.
 */
export function leftOutPart(
  folder: FolderSearchFolder,
  actions: LeftOutActions,
): HTMLElement {
  const part = el(
    'div',
    { className: 'left-out' },
    el('p', { className: 'left-out-head', textContent: 'Left out of search' }),
  );
  if (folder.generated.length > 0) {
    part.append(
      el('p', {
        className: 'left-out-intro',
        textContent: 'Generated folders. Tick one to search it after all.',
      }),
      el(
        'ul',
        { className: 'left-out-list' },
        ...folder.generated.map((found) =>
          generatedRow(folder.folder, found, actions),
        ),
      ),
    );
  }
  if (folder.leftOut.length > 0)
    part.append(
      el(
        'ul',
        { className: 'left-out-list' },
        ...folder.leftOut.map((rule) => ruleRow(folder.folder, rule, actions)),
      ),
    );
  part.append(addField(folder.folder, actions));
  return part;
}
