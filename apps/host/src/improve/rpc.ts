import type { HostContext, HostFeature } from '../host-feature.ts';
import { ImproveAriadne, type StartsRuns } from './improve.ts';

/** Agents improving Ariadne from inside it: `improve.*`. */
export function improveFeature(
  { db, workspace }: HostContext,
  runs: StartsRuns,
): HostFeature<'improve.status' | 'improve.setFolder' | 'improve.start'> {
  const improve = new ImproveAriadne({
    db,
    projects: workspace.projects,
    pages: workspace.pages,
    tasks: workspace.tasks,
    runs,
  });
  return {
    handlers: {
      'improve.status': () => improve.status(),
      'improve.setFolder': ({ path }) => improve.setFolder(path),
      'improve.start': ({ idea, harness }) => improve.start(idea, harness),
    },
  };
}
