import type { SharedFolderState } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';

/** The parts of the Shared files section the list draws into. */
export interface ListDom {
  element: HTMLElement;
  toggle: HTMLButtonElement;
  count: HTMLElement;
  body: HTMLElement;
  up: HTMLButtonElement;
  newFolder: HTMLButtonElement;
  rename: HTMLButtonElement;
  remove: HTMLButtonElement;
  /** **Link in page…**, whose panel opens under `bar`. */
  link: HTMLButtonElement;
  bar: HTMLElement;
  reveal: HTMLButtonElement;
  actions: HTMLElement;
  trail: HTMLElement;
  status: HTMLElement;
  rows: HTMLUListElement;
  dropHint: HTMLElement;
}

/**
 * The Shared files section: a head that opens and closes it, then the path
 * of the folder shown with Up a level and the actions on picked rows, a
 * status line, the rows and a hint about dropping. `mod` names Ctrl or
 * Cmd in tooltips.
 */
export function buildListDom(mod: string): ListDom {
  const count = el('span', { className: 'home-count' });
  const toggle = el('button', { type: 'button', className: 'shared-toggle' });
  toggle.append(
    icon('chevronRight'),
    el('h2', { textContent: 'Shared files' }),
    count,
  );
  const up = iconButton('up', 'Up a level', 'Backspace');
  const newFolder = iconButton('folderPlus', 'New folder', `${mod}+Alt+N`);
  const reveal = iconButton('reveal', 'Show in folder', 'Shift+Enter');
  for (const b of [up, newFolder, reveal]) b.classList.add('quiet');
  const rename = button('Rename', () => {}, {
    className: 'quiet small',
    title: 'Rename (F2)',
  });
  const remove = button('Delete', () => {}, {
    className: 'quiet small',
    title: 'Move to the trash (Delete)',
  });
  const link = button('Link in page…', () => {}, {
    className: 'quiet small',
    title: 'Add a chip that opens the file to a page',
  });
  // Where the link panel puts the keys back when it closes.
  link.dataset.focusKey = 'link:shared';
  const actions = el(
    'div',
    { className: 'shared-actions' },
    rename,
    remove,
    link,
    newFolder,
    reveal,
  );
  const trail = el('nav', { className: 'shared-trail' });
  trail.setAttribute('aria-label', 'Folder');
  const status = el('p', { className: 'hint shared-status' });
  status.setAttribute('role', 'status');
  const rows = el('ul', { className: 'shared-rows' });
  rows.setAttribute('role', 'listbox');
  rows.setAttribute('aria-multiselectable', 'true');
  rows.setAttribute('aria-label', 'Shared files');
  const dropHint = el('p', {
    className: 'hint shared-drop-hint',
    textContent: `Drop files here, or paste a screenshot (${mod}+V).`,
  });
  const bar = el('div', { className: 'shared-bar' }, up, trail, actions);
  const body = el(
    'div',
    { className: 'shared-body' },
    bar,
    status,
    rows,
    dropHint,
  );
  body.id = 'shared-files-body';
  toggle.setAttribute('aria-controls', body.id);
  const element = el(
    'section',
    { className: 'home-section shared-files' },
    el('div', { className: 'shared-head' }, toggle),
    body,
  );
  return {
    element,
    toggle,
    count,
    body,
    up,
    newFolder,
    rename,
    remove,
    link,
    bar,
    reveal,
    actions,
    trail,
    status,
    rows,
    dropHint,
  };
}

/** The path above the list: earlier folders as buttons, the one shown as text. */
export function drawTrail(
  trail: HTMLElement,
  steps: readonly { name: string; path: string }[],
  go: (path: string) => void,
): void {
  trail.replaceChildren(
    ...steps.flatMap((step, at) => {
      const last = at === steps.length - 1;
      const part = last
        ? el('span', { className: 'shared-here', textContent: step.name })
        : button(step.name, () => go(step.path), { className: 'quiet small' });
      if (last) part.setAttribute('aria-current', 'location');
      const sep = el('span', { className: 'shared-sep', textContent: '›' });
      sep.setAttribute('aria-hidden', 'true');
      return at === 0 ? [part] : [sep, part];
    }),
  );
}

/**
 * The buttons under the status line when there is no folder to list:
 * **Make a shared folder** and **Choose a folder…**, or for one that went,
 * **Make it again** and **Find it…**.
 */
export function stateButtons(
  projectId: string | undefined,
  shared: SharedFolderState | undefined,
  act: {
    make(projectId: string): void;
    choose(projectId: string): void;
  },
): HTMLElement[] {
  if (projectId === undefined || !shared || shared.state === 'ready') return [];
  const none = shared.state === 'none';
  const make = button(none ? 'Make a shared folder' : 'Make it again', () =>
    act.make(projectId),
  );
  const choose = button(
    none ? 'Choose a folder…' : 'Find it…',
    () => act.choose(projectId),
    { className: 'quiet' },
  );
  return [make, choose];
}
