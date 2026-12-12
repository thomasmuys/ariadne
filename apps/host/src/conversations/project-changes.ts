import {
  isArchived,
  LabelColor,
  ProjectDescription,
  ProjectIcon,
  ProjectName,
  type Project,
} from '@ariadne/contracts';
import { z } from 'zod';
import { findProject, projectName } from '../mcp-projects.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { ProjectError, type ProjectStore } from '../projects.ts';
import type { NewChange } from './changes.ts';
import { field } from './tools.ts';

const Details = z.object({
  name: ProjectName,
  description: ProjectDescription,
  icon: ProjectIcon,
  color: LabelColor.nullable(),
});

export const PROJECT_UNDO = [
  z.object({ kind: z.literal('project-created'), created: Details }),
  z.object({
    kind: z.literal('project-updated'),
    before: Details,
    after: Details,
  }),
  z.object({
    kind: z.literal('project-moved'),
    from: z.int().nonnegative(),
    to: z.int().nonnegative(),
  }),
] as const;
type ProjectUndo = z.infer<(typeof PROJECT_UNDO)[number]>;
const PROJECT_UNDO_KINDS: ReadonlySet<string> = new Set(
  PROJECT_UNDO.map((undo) => undo.shape.kind.value),
);

export function isProjectUndo(undo: { kind: string }): undo is ProjectUndo {
  return PROJECT_UNDO_KINDS.has(undo.kind);
}
type Stores = { projects?: ProjectStore | undefined };

function details({ name, description = '', icon, color }: Project) {
  return { name, description, icon, color };
}

function change(
  project: Project,
  summary: string,
  undo: ProjectUndo,
): NewChange {
  return {
    ref: { kind: 'project', id: project.id, title: projectName(project) },
    summary,
    undo,
  };
}

function activeIndex(projects: ProjectStore, id: string): number {
  return projects
    .list()
    .filter((p) => !isArchived(p))
    .findIndex((p) => p.id === id);
}

function watchExisting(
  watch: (
    projects: ProjectStore,
    project: Project,
  ) => () => NewChange | undefined,
) {
  return ({ projects }: Stores, args: unknown) => {
    if (!projects) throw new ProjectError('Projects are not available here.');
    try {
      return watch(
        projects,
        findProject(projects, field(args, 'project') ?? ''),
      );
    } catch (error) {
      // A missing or ambiguous project: the tool will report the problem.
      if (error instanceof ProjectError) return () => undefined;
      throw error;
    }
  };
}

export const PROJECT_WATCHERS = {
  create_project: ({ projects }: Stores, args: unknown) => {
    if (!projects) throw new ProjectError('Projects are not available here.');
    const known = new Set(projects.list().map((p) => p.id));
    const name = field(args, 'name')?.trim();
    return () => {
      const fresh = projects.list().filter((p) => !known.has(p.id));
      const added = fresh.find((p) => p.name === name) ?? fresh[0];
      return (
        added &&
        change(added, 'Created project', {
          kind: 'project-created',
          created: details(added),
        })
      );
    };
  },
  update_project: watchExisting((projects, project) => {
    const before = details(project);
    return () => {
      const saved = projects.get(project.id);
      const after = details(saved);
      const changed = changedDetails(before, after);
      if (!changed.length) return undefined;
      const summary = changed.includes('name')
        ? `Renamed project “${before.name}” to`
        : `Changed ${changed.join(', ').replace('color', 'colour')} of project`;
      return change(saved, summary, { kind: 'project-updated', before, after });
    };
  }),
  move_project: watchExisting((projects, project) => {
    const from = activeIndex(projects, project.id);
    return () => {
      const to = activeIndex(projects, project.id);
      if (from === to) return undefined;
      return change(project, `Moved project to position ${to + 1} ·`, {
        kind: 'project-moved',
        from,
        to,
      });
    };
  }),
};

function changedDetails(
  before: z.infer<typeof Details>,
  after: z.infer<typeof Details>,
) {
  return Details.keyof().options.filter((key) => before[key] !== after[key]);
}

/** Undo just the fields the reply changed, while they still hold its values. */
export function undoProject(
  { projects }: Stores,
  id: string,
  undo: ProjectUndo,
): void {
  if (!projects) throw new ProjectError('Projects are not available here.');
  const project = projects.list().find((p) => p.id === id);
  if (!project) return;
  const current = details(project);
  switch (undo.kind) {
    case 'project-created':
      if (changedDetails(undo.created, current).length)
        throw new ProjectError(
          'the project has changed since. Undo its edits first',
        );
      projects.removeIfUnused(id, AGENT_ORIGIN);
      return;
    case 'project-updated': {
      const { before, after } = undo;
      const restore = changedDetails(before, after).filter(
        (key) => current[key] === after[key],
      );
      if (!restore.length)
        throw new ProjectError('the project has changed since');
      projects.update(
        id,
        Object.fromEntries(restore.map((key) => [key, before[key]])),
        AGENT_ORIGIN,
      );
      return;
    }
    case 'project-moved':
      if (activeIndex(projects, id) !== undo.to)
        throw new ProjectError('the project has moved since');
      projects.move(id, undo.from, AGENT_ORIGIN);
      return;
  }
}
