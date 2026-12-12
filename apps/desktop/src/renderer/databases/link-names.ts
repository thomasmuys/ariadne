import {
  ME,
  personName,
  type LinkWords,
  type Page,
  type Project,
  type Property,
  type Task,
} from '@ariadne/contracts';

/*
 * What a relation's and a person's chips show (#1139): linked rows' and
 * pages' titles from the window's page list, tasks' from its task list,
 * identities' names from the people the host lists. A link to something
 * the window doesn't show (in the trash, deleted) draws no chip. The
 * window sets where these come from once, at start.
 */

/** Where the names come from, and how a chip opens what it links. */
export interface LinkSource {
  /** Every page in the tree, and every task, for a relation's picker. */
  pages(): readonly Page[];
  tasks(): readonly Task[];
  /** The projects in use, whose tasks a relation can link (#1166). */
  projects(): readonly Pick<Project, 'id' | 'name'>[];
  page(id: string): Page | undefined;
  task(id: string): Task | undefined;
  /** Whether tasks have loaded, so a missing one is really gone. */
  tasksReady(): boolean;
  /** Your identities' names by id. */
  identities(): ReadonlyMap<string, string>;
  openPage(id: string): void;
  openTask(id: string): void;
}

const NONE: LinkSource = {
  pages: () => [],
  tasks: () => [],
  projects: () => [],
  page: () => undefined,
  task: () => undefined,
  tasksReady: () => false,
  identities: () => new Map(),
  openPage: () => undefined,
  openTask: () => undefined,
};

let source: LinkSource = NONE;
const listeners = new Set<() => void>();

/** Calls `listener` when names chips show may have changed: tasks loaded. */
export function onLinkNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Calls `draw` whenever linked rows', tasks' or people's names change, as
 * chips show them, until `signal` aborts.
 */
export function redrawOnLinkNames(
  draw: () => unknown,
  signal: AbortSignal | undefined,
): void {
  const stop = onLinkNames(() => void draw());
  signal?.addEventListener('abort', stop, { once: true });
}

/** Tells views that show chips to draw them again. */
export function linkNamesChanged(): void {
  for (const listener of listeners) listener();
}

/**
 * What a relation's or person's chips read for `value`, so a view redraws
 * a cell when a linked title changes; empty for other types.
 */
export function linkStamp(
  property: Pick<Property, 'type' | 'options'>,
  value: unknown,
): string {
  if (!Array.isArray(value)) return '';
  const ids = value.filter((id): id is string => typeof id === 'string');
  if (property.type === 'person') return ids.map(personWords).join('\n');
  if (property.type !== 'relation') return '';
  return linkChips(property, ids)
    .map((chip) => `${chip.icon ?? ''} ${chip.title}`)
    .join('\n');
}

/** Sets where chips find names and open links: the window's lists. */
export function setLinkSource(next: LinkSource): void {
  source = next;
}

/** One linked thing as its chip shows it. */
export interface LinkChip {
  /** `page` or `task`: what opening it opens. */
  kind: 'page' | 'task';
  id: string;
  title: string;
  icon: string | null;
}

/**
 * The chips relation `property`'s `ids` show, in order: rows, pages and
 * tasks the window has, Untitled for no title. Tasks still loading show as
 * a placeholder; anything else missing is in the trash or gone.
 */
export function linkChips(
  property: Pick<Property, 'options'>,
  ids: readonly string[],
): LinkChip[] {
  const tasks = property.options.relation?.to === 'tasks';
  return ids.flatMap((id): LinkChip[] => {
    if (tasks) {
      const task = source.task(id);
      if (!task) {
        return source.tasksReady()
          ? []
          : [{ kind: 'task', id, title: '…', icon: null }];
      }
      return [
        {
          kind: 'task',
          id,
          title: `${task.key} ${task.title}`.trim(),
          icon: null,
        },
      ];
    }
    const page = source.page(id);
    return page
      ? [{ kind: 'page', id, title: page.title || 'Untitled', icon: page.icon }]
      : [];
  });
}

/** A person in words: You, an identity's name, a contact's name. */
export function personWords(ref: string): string {
  remember(ref);
  return personName(ref, source.identities());
}

/** Most people this window remembers from the chips it drew. */
const MAX_SEEN = 500;
/** People named in chips drawn so far, oldest first, for a filter's picker. */
const seen = new Set<string>();

function remember(ref: string): void {
  if (ref === ME || ref.startsWith('identity:')) return;
  seen.delete(ref);
  seen.add(ref);
  if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value ?? '');
}

/**
 * The people a filter can pick, by name: You, your identities, and the
 * people this window has shown in chips.
 */
export function knownPeople(): { value: string; text: string }[] {
  const identities = [...source.identities()].map(([id, name]) => ({
    value: `identity:${id}`,
    text: name,
  }));
  const others = [...seen].map((ref) => ({
    value: ref,
    text: personName(ref),
  }));
  const byName = (a: { text: string }, b: { text: string }) =>
    a.text.localeCompare(b.text);
  return [
    { value: ME, text: 'You' },
    ...identities.sort(byName),
    ...others.sort(byName),
  ];
}

/**
 * Opens what the chip under `event` links, if the event is on one.
 * Answers whether it did, so the click does nothing else.
 */
export function openChip(event: Event): boolean {
  const chip =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-open-kind]')
      : null;
  const id = chip?.dataset.openId;
  if (!chip || !id) return false;
  event.preventDefault();
  event.stopPropagation();
  openLink(chip.dataset.openKind === 'task' ? 'task' : 'page', id);
  return true;
}

/** Opens a linked row or page, or a linked task in Tasks. */
export function openLink(kind: LinkChip['kind'], id: string): void {
  if (kind === 'task') source.openTask(id);
  else source.openPage(id);
}

/**
 * Linked titles and identities' names as this window knows them, so a
 * view's search finds a row by what its chips say and sorts people by name.
 */
export function chipWords(): LinkWords {
  return {
    title: (id) => {
      const task = source.task(id);
      return task ? `${task.key} ${task.title}`.trim() : source.page(id)?.title;
    },
    identities: source.identities(),
  };
}

/** The task or page list a relation's picker offers. */
export function linkCandidates(
  property: Pick<Property, 'options'>,
): LinkChip[] {
  const target = property.options.relation;
  if (target?.to === 'tasks') {
    const { projectId } = target;
    const tasks = source.tasks();
    const kept =
      projectId === undefined
        ? tasks
        : tasks.filter((task) => task.projectId === projectId);
    return kept.map((task) => ({
      kind: 'task',
      id: task.id,
      title: `${task.key} ${task.title}`.trim(),
      icon: null,
    }));
  }
  const pages = source.pages();
  const kept =
    target?.to === 'database'
      ? pages.filter(
          (page) => page.parentId === target.databaseId && !page.isTemplate,
        )
      : pages.filter((page) => !page.isTemplate);
  return kept.map((page) => ({
    kind: 'page',
    id: page.id,
    title: page.title || 'Untitled',
    icon: page.icon,
  }));
}

/** `items` with the one whose id is `own` first, the rest by name. */
function ownFirst<T extends { id: string }>(
  items: readonly T[],
  own: string | undefined,
  name: (item: T) => string,
): T[] {
  return [
    ...items.filter((item) => item.id === own),
    ...items
      .filter((item) => item.id !== own)
      .sort((a, b) => name(a).localeCompare(name(b))),
  ];
}

/**
 * What a new relation can link to, as Add a property lists it: the rows of
 * a database and the tasks of a project (#1166), each with this database
 * or project first, then any task and any page. A project's tasks come
 * first on a task's own properties.
 */
export function relationTargets(
  databaseId: string | undefined,
): { value: string; text: string; group: string }[] {
  const title = (page: Page) => page.title || 'Untitled';
  const found = source
    .pages()
    .filter((page) => page.isDatabase && !page.isTemplate);
  const databases = ownFirst(found, databaseId, title).map((page) => ({
    value: `database:${page.id}`,
    text:
      page.id === databaseId ? `${title(page)} (this database)` : title(page),
    group: 'Rows of a database',
  }));
  const name = (project: Pick<Project, 'name'>) => project.name || 'Untitled';
  const projects = ownFirst(source.projects(), databaseId, name).map(
    (project) => ({
      value: `project:${project.id}`,
      text:
        project.id === databaseId
          ? `${name(project)} (this project)`
          : name(project),
      group: 'Tasks of a project',
    }),
  );
  const ofProject = projects.some((p) => p.value === `project:${databaseId}`);
  return [
    ...(ofProject ? [...projects, ...databases] : [...databases, ...projects]),
    { value: 'tasks', text: 'Any task', group: 'Other' },
    { value: 'pages', text: 'Any page', group: 'Other' },
  ];
}

/** What a relation links to, in words: "Rows of Authors, shown there too". */
export function relationWords(property: Pick<Property, 'options'>): string {
  const target = property.options.relation;
  if (!target) return 'Nothing';
  if (target.to === 'pages') return 'Any page';
  if (target.to === 'tasks' && target.projectId === undefined) {
    return 'Any task';
  }
  const words =
    target.to === 'tasks'
      ? `Tasks of ${projectName(target.projectId)}`
      : `Rows of ${source.page(target.databaseId)?.title || 'Untitled'}`;
  return target.partnerId ? `${words}, shown there too` : words;
}

function projectName(id: string | undefined): string {
  return source.projects().find((p) => p.id === id)?.name || 'a project';
}
