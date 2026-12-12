// @vitest-environment happy-dom
import type { Page, Person, Property, Task } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLinkMenu, personLines, relationLines } from './link-menu.ts';
import {
  knownPeople,
  linkCandidates,
  linkStamp,
  openChip,
  relationTargets,
  relationWords,
  setLinkSource,
  type LinkSource,
} from './link-names.ts';
import { cellOf } from './property-display.ts';
import { valueControls } from './views/filter-values.ts';
import { conditionText } from './views/filter-words.ts';

/* Relations' and people's chips and their menu (#1139). */

const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOOKS = uuid(1);
const AUTHORS = uuid(2);
const [HERBERT, AUSTEN, DICK, NOTE] = [uuid(3), uuid(4), uuid(5), uuid(6)];
const TASK = uuid(7);
const IDENTITY = uuid(8);
const [GAME, TOOLS, OTHER_TASK] = [uuid(10), uuid(11), uuid(12)];

const page = (id: string, title: string, extra: Partial<Page> = {}): Page => ({
  id,
  parentId: null,
  title,
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: false,
  projectId: null,
  updatedAt: '2026-12-12T00:00:00.000Z',
  ...extra,
});

const PAGES = [
  page(BOOKS, 'Books', { isDatabase: true }),
  page(AUTHORS, 'Authors', { isDatabase: true }),
  page(HERBERT, 'Herbert', { parentId: AUTHORS }),
  page(AUSTEN, 'Austen', { parentId: AUTHORS, icon: '✒️' }),
  page(DICK, 'Dick', { parentId: AUTHORS }),
  page(NOTE, 'Reading list'),
  // A row template is no row: never a link target (#914).
  page(uuid(9), 'Author template', { parentId: AUTHORS, isTemplate: true }),
];
const TASKS = [
  { id: TASK, key: 'T-12', title: 'Read Dune', projectId: GAME } as Task,
  { id: OTHER_TASK, key: 'T-13', title: 'Oil', projectId: TOOLS } as Task,
];
const PROJECTS = [
  { id: TOOLS, name: 'Tools' },
  { id: GAME, name: 'Game' },
];

const relation = (to: Property['options']['relation']): Property => ({
  id: uuid(20),
  databaseId: BOOKS,
  name: 'Written by',
  type: 'relation',
  options: { relation: to },
});
const WRITTEN = relation({ to: 'database', databaseId: AUTHORS });
const TODO = relation({ to: 'tasks' });
const WHO: Property = {
  id: uuid(21),
  databaseId: BOOKS,
  name: 'Who',
  type: 'person',
  options: {},
};

let opened: string[];
let tasksReady: boolean;

beforeEach(() => {
  opened = [];
  tasksReady = true;
  const source: LinkSource = {
    pages: () => PAGES,
    tasks: () => TASKS,
    projects: () => PROJECTS,
    page: (id) => PAGES.find((p) => p.id === id),
    task: (id) => TASKS.find((t) => t.id === id),
    tasksReady: () => tasksReady,
    identities: () => new Map([[IDENTITY, 'Work']]),
    openPage: (id) => opened.push(`page:${id}`),
    openTask: (id) => opened.push(`task:${id}`),
  };
  setLinkSource(source);
});
afterEach(() => {
  setLinkSource({
    pages: () => [],
    tasks: () => [],
    projects: () => [],
    page: () => undefined,
    task: () => undefined,
    tasksReady: () => false,
    identities: () => new Map(),
    openPage: () => undefined,
    openTask: () => undefined,
  });
});

describe('chips', () => {
  it('show linked rows by title, leave out what is gone, and open on a click', () => {
    const { nodes, words } = cellOf(WRITTEN, [AUSTEN, uuid(99), HERBERT]);
    expect(words).toBe('Austen, Herbert');
    const box = document.createElement('div');
    box.append(...nodes);
    const chip = box.querySelector<HTMLElement>('[data-open-id]')!;
    expect(chip.textContent).toBe('✒️Austen');
    box.addEventListener('click', (event) => openChip(event));
    chip.click();
    expect(opened).toEqual([`page:${AUSTEN}`]);
  });

  it('show tasks by key, and wait for tasks to load before dropping one', () => {
    expect(cellOf(TODO, [TASK]).words).toBe('T-12 Read Dune');
    tasksReady = false;
    expect(cellOf(TODO, [uuid(98)]).words).toBe('…');
    tasksReady = true;
    expect(cellOf(TODO, [uuid(98)]).words).toBe('Empty');
  });

  it('name people, identities by their names', () => {
    expect(
      cellOf(WHO, ['me', `identity:${IDENTITY}`, 'Ann Lee <ann@example.com>'])
        .words,
    ).toBe('You, Work, Ann Lee');
  });

  it('stamp what they read, so a renamed link redraws its cell', () => {
    const before = linkStamp(WRITTEN, [DICK]);
    PAGES[4] = page(DICK, 'Philip K. Dick', { parentId: AUTHORS });
    expect(linkStamp(WRITTEN, [DICK])).not.toBe(before);
    expect(linkStamp({ type: 'text', options: {} }, 'x')).toBe('');
  });
});

describe('the menu', () => {
  it('lists what is linked first, then rows of the database that match, not its templates', () => {
    const lines = relationLines(WRITTEN, [DICK], '');
    expect(lines.map((l) => [l.title, l.picked])).toEqual([
      [expect.stringContaining('Dick'), true],
      ['Herbert', false],
      ['Austen', false],
    ]);
    expect(relationLines(WRITTEN, [DICK], 'aus').map((l) => l.title)).toEqual([
      'Austen',
    ]);
    expect(
      relationLines(relation({ to: 'pages' }), [], 'reading').map(
        (l) => l.title,
      ),
    ).toEqual(['Reading list']);
  });

  it('offers a typed address as someone new, once', () => {
    const people: Person[] = [{ ref: 'me', name: 'You', detail: 'You' }];
    expect(personLines([], people, 'zoe@example.com').at(-1)).toMatchObject({
      id: 'zoe@example.com',
      detail: 'New',
    });
    expect(personLines(['zoe@example.com'], people, 'zoe@example.com')).toEqual(
      [expect.objectContaining({ id: 'zoe@example.com', picked: true })],
    );
  });

  it('links and unlinks with Enter, staying open, and opens with Ctrl+Enter', () => {
    const picked: (string[] | null)[] = [];
    const menu = createLinkMenu({
      property: WRITTEN,
      value: [DICK],
      pick: (value) => picked.push(value),
      people: () => Promise.resolve([]),
      open: (kind, id) => opened.push(`${kind}:${id}`),
      showError: () => undefined,
    });
    document.body.append(menu.element);
    const field = menu.element.querySelector('input')!;
    const key = (key: string, ctrlKey = false) =>
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }),
      );
    key('Enter', true);
    expect(opened).toEqual([`page:${DICK}`]);
    key('ArrowDown');
    key('Enter');
    expect(picked).toEqual([[DICK, HERBERT]]);
    key('ArrowUp');
    key('Enter');
    expect(picked.at(-1)).toEqual([HERBERT]);
    expect(
      menu.element.querySelector('[aria-selected="true"]')?.textContent,
    ).toContain('Herbert');
    menu.close();
    menu.element.remove();
  });

  it('lists this database first among what a new relation links to', () => {
    expect(relationTargets(BOOKS).map((t) => t.text)).toEqual([
      'Books (this database)',
      'Authors',
      'Game',
      'Tools',
      'Any task',
      'Any page',
    ]);
  });

  it('links a project’s tasks, its own project first on a task (#1166)', () => {
    expect(relationTargets(TOOLS).map((t) => t.value)).toEqual([
      `project:${TOOLS}`,
      `project:${GAME}`,
      `database:${AUTHORS}`,
      `database:${BOOKS}`,
      'tasks',
      'pages',
    ]);
    expect(relationTargets(TOOLS)[0]?.text).toBe('Tools (this project)');
    const ofGame = relation({
      to: 'tasks',
      projectId: GAME,
      partnerId: uuid(30),
    });
    expect(linkCandidates(ofGame).map((c) => c.title)).toEqual([
      'T-12 Read Dune',
    ]);
    expect(linkCandidates(TODO)).toHaveLength(2);
    expect(relationWords(ofGame)).toBe('Tasks of Game, shown there too');
    expect(relationWords(TODO)).toBe('Any task');
  });
});

describe('filters', () => {
  it('pick a linked row by title and people by name, and word them in chips', () => {
    expect(
      valueControls({
        field: WRITTEN,
        condition: { property: WRITTEN.id, operator: 'contains' },
        key: 'f',
        set: () => undefined,
        focus: () => undefined,
      })[0]?.classList.contains('picker'),
    ).toBe(true);
    cellOf(WHO, ['Ann Lee <ann@example.com>']);
    const people = knownPeople().map((p) => p.text);
    // You and your identities first; then people shown in chips by name.
    expect(people.slice(0, 2)).toEqual(['You', 'Work']);
    expect(people).toContain('Ann Lee');
    const properties = [WRITTEN, WHO];
    expect(
      conditionText(properties, {
        property: WRITTEN.id,
        operator: 'contains',
        value: HERBERT,
      }),
    ).toBe('Written by contains Herbert');
    expect(
      conditionText(properties, {
        property: WHO.id,
        operator: 'does_not_contain',
        value: `identity:${IDENTITY}`,
      }),
    ).toBe('Who does not contain Work');
  });
});
