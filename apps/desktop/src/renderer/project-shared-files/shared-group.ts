import {
  isArchived,
  SHARED_FOLDERS_PARENT,
  type Project,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type {
  ProjectSettingsContext,
  ProjectSettingsGroup,
} from '../project-settings/group.ts';
import { filesText } from './shared-text.ts';

/**
 * A button of the group, kept focused across redraws by its key. Keys are
 * by place, so the button that takes another's place in the next state
 * keeps the focus: `primary` (Make, Make it again, Open folder), `choose`
 * (Choose, Find it, Change) and `stop`, which falls back to `primary`.
 */
function action(
  { label, key, title }: { label: string; key: string; title?: string },
  run: () => Promise<void>,
  context: ProjectSettingsContext,
): HTMLButtonElement {
  const b = button(label, () => {
    // Busy until it settles, and says so, without dropping its focus as
    // `disabled` would; Settings redraws with the answer.
    if (b.getAttribute('aria-busy') === 'true') return;
    b.setAttribute('aria-busy', 'true');
    b.setAttribute('aria-disabled', 'true');
    run()
      .catch(context.onError)
      .finally(() => {
        b.removeAttribute('aria-busy');
        b.removeAttribute('aria-disabled');
        const lost = !b.isConnected && document.activeElement === document.body;
        if (lost)
          document
            .querySelector<HTMLElement>('[data-focus-key="shared:primary"]')
            ?.focus();
      });
  });
  b.dataset['focusKey'] = `shared:${key}`;
  if (title) b.title = title;
  return b;
}

/** The folder's path, and beside it its file count or why it is marked. */
function folderRow(path: string, beside: HTMLElement): HTMLElement {
  return el(
    'p',
    { className: 'shared-folder-row' },
    el('span', { className: 'folder-path', textContent: path }),
    beside,
  );
}

const actions = (...buttons: HTMLButtonElement[]) =>
  el('div', { className: 'settings-actions' }, ...buttons);

/** **Search inside shared files**, by project, while its answer is on its way. */
const savingSearch = new Map<string, boolean>();

/** **Search inside shared files**: whether search reads the files' text. */
function searchSwitch(
  projectId: string,
  on: boolean,
  context: ProjectSettingsContext,
): HTMLElement[] {
  const box = el('input', {
    type: 'checkbox',
    checked: savingSearch.get(projectId) ?? on,
  });
  box.dataset['focusKey'] = 'shared:search';
  box.addEventListener('change', () => {
    const want = box.checked;
    savingSearch.set(projectId, want);
    context.shared.follower
      .setSearch(projectId, want)
      .catch(context.onError)
      .finally(() => {
        savingSearch.delete(projectId);
        // Back to what is stored, if it failed.
        context.redraw();
      });
  });
  return [
    el(
      'label',
      { className: 'setting-check' },
      box,
      'Search inside shared files',
    ),
    el('p', {
      className: 'hint',
      textContent:
        'Ctrl+K and the project’s search find words inside its text files, not only their names. What Ariadne reads stays on this computer.',
    }),
  ];
}

/** What the group shows for `project`'s shared folder, and its buttons. */
function controls(project: Project, context: ProjectSettingsContext): Node[] {
  const { shared } = context;
  const id = project.id;
  const state = shared.follower.get(id);
  const press = (label: string, key: string, run: () => Promise<void>) =>
    action({ label, key }, run, context);
  if (!state) return [el('p', { className: 'hint', textContent: 'Checking…' })];
  if (isArchived(project))
    return [
      el('p', {
        className: 'hint',
        textContent:
          state.state === 'none'
            ? 'No shared folder. Restore the project to make one.'
            : `${state.path}. Restore the project to change it.`,
      }),
    ];
  const stop = action(
    {
      label: 'Stop sharing',
      key: 'stop',
      title: 'Agents stop getting it. The folder and its files stay.',
    },
    () => shared.stop(id),
    context,
  );
  switch (state.state) {
    case 'none':
      return [
        el('p', {
          className: 'hint',
          textContent: `No shared folder yet. Make one in Documents › ${SHARED_FOLDERS_PARENT}, or choose a folder you already have.`,
        }),
        actions(
          action(
            {
              label: 'Make a shared folder',
              key: 'primary',
              title: `Makes a folder named after the project in Documents › ${SHARED_FOLDERS_PARENT}`,
            },
            () => shared.make(id),
            context,
          ),
          press('Choose a folder…', 'choose', () => shared.choose(id)),
        ),
      ];
    case 'missing':
      return [
        folderRow(
          state.path,
          el('span', {
            className: 'badge',
            textContent: 'Folder not found',
            title:
              'It was moved, deleted, or is on a drive that is not connected.',
          }),
        ),
        el('p', {
          className: 'hint',
          textContent:
            'Runs start without it until it is back. Make it again where it was, or find where it is now.',
        }),
        actions(
          press('Make it again', 'primary', () => shared.make(id)),
          press('Find it…', 'choose', () => shared.choose(id)),
          stop,
        ),
        ...searchSwitch(id, state.searchInside, context),
      ];
    case 'ready':
      return [
        folderRow(
          state.path,
          el('span', { className: 'hint', textContent: filesText(state) }),
        ),
        actions(
          press('Open folder', 'primary', () => shared.open(id)),
          press('Change…', 'choose', () => shared.choose(id)),
          stop,
        ),
        ...searchSwitch(id, state.searchInside, context),
      ];
  }
}

/**
 * Settings › Projects › Shared files: the folder the user and every agent
 * run in the project read and write. Make one, choose one, open it, change
 * it or stop sharing it; a folder that went shows **Folder not found** with
 * **Make it again** and **Find it**.
 */
export const sharedFilesGroup: ProjectSettingsGroup = {
  id: 'shared-files',
  title: 'Shared files',
  settings: [
    {
      label: 'Shared folder',
      help: 'A folder you and every agent in the project can read and write: for designs, notes, screenshots, reports and hand-offs.',
      keywords: [
        'shared files',
        'shared folder',
        'files',
        'documents',
        'hand-off',
        'reports',
        'screenshots',
      ],
      anchor: 'project-settings-shared-files',
    },
    {
      label: 'Search inside shared files',
      help: 'Search finds words inside the shared folder’s text files, not only their names.',
      keywords: ['search', 'index', 'text', 'find in files'],
      anchor: 'project-settings-shared-files',
    },
  ],
  mount(context) {
    /** Projects asked about while the section shows. */
    const asked = new Set<string>();
    let stop: (() => void) | undefined;
    return {
      draw(project) {
        if (!asked.has(project.id)) {
          asked.add(project.id);
          context.shared.follower.load(project.id).catch(context.onError);
        }
        // Stop sharing leaves no Stop button: focus goes to what replaced it.
        const focused = document.activeElement as HTMLElement | null;
        if (focused?.dataset['focusKey'] === 'shared:stop')
          queueMicrotask(() => {
            if (document.activeElement === document.body)
              document
                .querySelector<HTMLElement>('[data-focus-key="shared:primary"]')
                ?.focus();
          });
        return [
          el('p', {
            className: 'settings-intro',
            textContent:
              'A folder on this computer that you and every agent run in the project can read and write: for designs, notes, screenshots, reports and hand-offs. A project with no linked folder runs its agents here.',
          }),
          ...controls(project, context),
        ];
      },
      show() {
        asked.clear();
        stop = context.shared.follower.onChange(() => context.redraw());
      },
      hide() {
        stop?.();
        stop = undefined;
      },
    };
  },
};
