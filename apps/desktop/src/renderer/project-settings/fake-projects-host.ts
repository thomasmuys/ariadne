import type { Project } from '@ariadne/contracts';

/** For tests: a project with defaults, numbered so each id differs. */
let made = 0;
export function testProject(
  name: string,
  fields: Partial<Project> = {},
): Project {
  made += 1;
  return {
    id: `00000000-0000-4000-a000-${String(made).padStart(12, '0')}`,
    name,
    icon: '',
    color: null,
    pinned: false,
    position: made,
    folders: [],
    ai: null,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...fields,
  };
}

/**
 * For tests: a host that keeps projects in memory and answers the project
 * methods as the real one does, noting every call it was asked.
 */
export function fakeProjectsHost(initial: Project[] = []) {
  let projects = [...initial];
  const calls: { method: string; params: unknown }[] = [];
  const change = (id: string, edit: (project: Project) => Project) => {
    projects = projects.map((x) => (x.id === id ? edit(x) : x));
    const changed = projects.find((x) => x.id === id);
    if (!changed) throw new Error('No such project');
    return changed;
  };
  type Params = Partial<Project> & {
    id: string;
    path: string;
    archived?: boolean;
  };
  function answer(method: string, params?: unknown): unknown {
    // The model lists the AI model field offers.
    if (method === 'ai.localServer')
      return { url: 'http://localhost:11434/v1', models: ['qwen3:8b'] };
    if (method === 'runs.models') return { models: [] };
    calls.push({ method, params });
    const p = params as Params;
    switch (method) {
      case 'projects.create': {
        const created = testProject(p.name!);
        projects.push(created);
        return created;
      }
      case 'projects.update': {
        const { id, archived, ...fields } = p;
        return change(id, (x) => ({
          ...x,
          ...fields,
          ...(archived === undefined
            ? {}
            : { archivedAt: archived ? '2026-12-11T10:00:00.000Z' : null }),
        }));
      }
      case 'projects.addFolder':
        if (!p.path.startsWith('/'))
          throw new Error('A linked folder needs a full path');
        return change(p.id, (x) => ({
          ...x,
          folders: [...x.folders, { path: p.path, missing: false }],
        }));
      case 'projects.removeFolder':
        return change(p.id, (x) => ({
          ...x,
          folders: x.folders.filter((f) => f.path !== p.path),
        }));
      case 'projects.delete':
        projects = projects.filter((x) => x.id !== p.id);
        return { deleted: p.id };
      case 'identities.suggest':
        return null;
    }
    throw new Error(`unexpected ${method}`);
  }
  /** Answers on a later turn, as the real host does, or rejects. */
  const call = (method: string, params?: unknown): Promise<unknown> => {
    try {
      return Promise.resolve(answer(method, params));
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  };
  return {
    call,
    calls,
    /** Every project, archived ones too. */
    all: () => projects,
    active: () => projects.filter((x) => x.archivedAt === null),
    archived: () => projects.filter((x) => x.archivedAt !== null),
    /** Puts a project the window took in place, as the window's list does. */
    take(project: Project) {
      projects = projects.some((x) => x.id === project.id)
        ? projects.map((x) => (x.id === project.id ? project : x))
        : [...projects, project];
    },
  };
}
