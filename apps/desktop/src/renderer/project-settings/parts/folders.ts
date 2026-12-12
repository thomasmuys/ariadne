import type { Project } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { createIdentitySuggestions } from '../../identities/identity-suggestions.ts';
import type { ProjectSettingsContext, ProjectSettingsGroup } from '../group.ts';

/**
 * The folders on disk a project links, where its agent runs work, with
 * Undo after an unlink. Linking one whose GitHub owner another identity
 * knows offers that identity.
 */
export const foldersGroup: ProjectSettingsGroup = {
  id: 'folders',
  title: 'Folders',
  settings: [
    {
      label: 'Link folder',
      help: 'The folders on disk where the project’s agent runs work.',
      keywords: ['folders', 'repository', 'repo', 'directory', 'unlink'],
      anchor: 'project-settings-link-folder',
    },
  ],
  mount(context) {
    const suggestions = createIdentitySuggestions({
      api: context.api,
      changed: context.redraw,
    });
    const saveIdentity = (project: Project) => (identityId: string) =>
      context.save(project.id, { identityId });

    function draw(project: Project): Node[] {
      const list = el('ul', { className: 'project-folders' });
      list.setAttribute('aria-label', `Folders of ${project.name}`);
      list.append(
        ...project.folders.map((folder) => folderRow(context, project, folder)),
      );
      if (project.folders.length === 0) {
        list.append(
          el('li', {
            className: 'hint',
            textContent: 'No folders linked yet.',
          }),
        );
      }
      const add = button('Link folder…', () => link(project), {
        id: 'project-settings-link-folder',
        className: 'link-folder',
      });
      add.dataset['focusKey'] = 'link-folder';
      const offer = suggestions.element(project, saveIdentity(project));
      return [
        el('p', {
          className: 'settings-intro',
          textContent:
            'Agent runs work in these folders, and see only this project’s pages and tasks there. Ariadne only remembers where they are.',
        }),
        list,
        ...(offer ? [offer] : []),
        el('div', { className: 'settings-actions' }, add),
      ];
    }

    /** Links the folders the user picks, one after another. */
    function link(project: Project): void {
      context.api
        .pickFolders()
        .then(async (paths) => {
          let latest: Project | undefined;
          let linked = 0;
          try {
            for (const path of paths) {
              latest = await context.api.call('projects.addFolder', {
                id: project.id,
                path,
              });
              linked += 1;
            }
          } finally {
            // Show what did get linked, even when a later folder failed.
            if (latest) {
              context.take(latest);
              context.showNotice(
                `Linked ${linked} ${linked === 1 ? 'folder' : 'folders'} to ${latest.name}.`,
              );
              suggestions.ask(latest.id);
            }
          }
        })
        .catch(context.onError);
    }

    return { draw };
  },
};

/** One linked folder, marked when it is not on this computer, with Unlink. */
function folderRow(
  context: ProjectSettingsContext,
  project: Project,
  folder: Project['folders'][number],
): HTMLLIElement {
  const row = el(
    'li',
    {},
    el('span', { className: 'folder-path', textContent: folder.path }),
  );
  if (folder.missing) {
    row.append(
      el('span', {
        className: 'badge',
        textContent: 'Not found',
        title: 'This folder is not on this computer right now.',
      }),
    );
  }
  const unlink = button('Unlink', () => {
    context.api
      .call('projects.removeFolder', { id: project.id, path: folder.path })
      .then((updated) => {
        context.take(updated);
        context.focus('link-folder');
        context.showNotice(`Unlinked ${folder.path}.`, {
          label: 'Undo',
          name: `Link ${folder.path} again`,
          run: () =>
            void context.api
              .call('projects.addFolder', { id: project.id, path: folder.path })
              .then(context.take)
              .catch(context.onError),
        });
      })
      .catch(context.onError);
  });
  unlink.className = 'quiet small';
  unlink.setAttribute('aria-label', `Unlink ${folder.path}`);
  unlink.dataset['focusKey'] = `unlink:${folder.path}`;
  row.append(unlink);
  return row;
}
