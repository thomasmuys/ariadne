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

/** A button of the group, kept focused across redraws by its key. */
function action(
  { label, key, title }: { label: string; key: string; title?: string },
  run: () => Promise<void>,
  context: ProjectSettingsContext,
): HTMLButtonElement {
  const b = button(label, () => {
    // Busy until it settles, and says so; Settings redraws with the answer.
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    run()
      .catch(context.onError)
      .finally(() => {
        b.disabled = false;
        b.removeAttribute('aria-busy');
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
              key: 'make',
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
          press('Make it again', 'remake', () => shared.make(id)),
          press('Find it…', 'find', () => shared.choose(id)),
          stop,
        ),
      ];
    case 'ready':
      return [
        folderRow(
          state.path,
          el('span', { className: 'hint', textContent: filesText(state) }),
        ),
        actions(
          press('Open folder', 'open', () => shared.open(id)),
          press('Change…', 'change', () => shared.choose(id)),
          stop,
        ),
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
