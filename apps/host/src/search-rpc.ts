import { hasSpan, type RpcMethodName } from '@ariadne/contracts';
import type { WorkspaceDb } from './db/index.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { scopeTerms, type SearchScope } from './search-scope.ts';
import type { MeaningFilter } from './semantic.ts';

type SearchMethod = Extract<RpcMethodName, `search.${string}`>;

/** What a search by meaning keeps to. */
export interface MeaningScope extends Omit<SearchScope, 'limit'> {
  kind?: 'page' | 'task' | undefined;
}

/**
 * Which pages and tasks a search by meaning may return under `scope`, or
 * undefined when it keeps them all. Pages in the trash, and without a
 * project in scope those of archived projects, are never kept.
 */
export function meaningFilter(
  db: WorkspaceDb,
  { kind, ...scope }: MeaningScope,
): MeaningFilter | undefined {
  if (
    kind === undefined &&
    scope.projectId === undefined &&
    !hasSpan(scope) &&
    !anyArchived(db)
  )
    return undefined;
  const terms = scopeTerms(scope, {
    project: 'project_id',
    changed: 'updated_at',
  });
  const sqlite = db.$client;
  const found = {
    page: sqlite.prepare(`SELECT 1 FROM live_pages WHERE id = ? ${terms.sql}`),
    task: sqlite.prepare(`SELECT 1 FROM tasks WHERE id = ? ${terms.sql}`),
  };
  return (itemKind, id) =>
    (kind === undefined || kind === itemKind) &&
    found[itemKind].get(id, ...terms.args) !== undefined;
}

/** Whether any project is archived, so a search must leave some out. */
function anyArchived(db: WorkspaceDb): boolean {
  return (
    db.$client
      .prepare('SELECT 1 FROM projects WHERE archived_at IS NOT NULL LIMIT 1')
      .get() !== undefined
  );
}

/** Search by meaning, when the host has a model. */
export function searchFeature({
  db,
  workspace: { semantic },
}: HostContext): HostFeature<SearchMethod> {
  return {
    handlers: {
      'search.meaning': async ({ query, limit, ...scope }) =>
        semantic
          ? {
              hits: await semantic.search(
                query,
                limit,
                meaningFilter(db, scope),
              ),
              state: semantic.state,
            }
          : { hits: [], state: 'off' as const },
    },
  };
}
