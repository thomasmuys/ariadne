import type { HostContext, HostFeature } from '../host-feature.ts';

/**
 * A project's Activity feed. Tasks and runs already tell every client when
 * they change; a page's saved version only tells the clients watching that
 * page, so this tells them all which project's activity it adds to.
 */
export function projectActivityFeature({
  workspace: { pages, activity },
  clients,
}: Pick<
  HostContext,
  'workspace' | 'clients'
>): HostFeature<'projects.activity'> {
  pages.onChange((change) => {
    if (change.kind !== 'versions') return;
    const projectId = activity.projectOfPage(change.id);
    if (projectId === undefined) return;
    clients.broadcast({
      type: 'event',
      event: 'projects.activity',
      data: { projectId },
    });
  });
  return {
    handlers: {
      'projects.activity': (query) => activity.list(query),
    },
  };
}
