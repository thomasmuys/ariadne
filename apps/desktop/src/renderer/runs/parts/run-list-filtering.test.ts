// @vitest-environment happy-dom
import type { AgentRun, Project, RunSearchHit } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunList } from '../state/run-list.ts';
import { RUN_FILTERS_KEY } from '../state/run-filters.ts';
import type { RunsContext } from './context.ts';
import { createRunListPane } from './run-list-pane.ts';
import type { SavedPrompts } from './saved-prompts.ts';

const GAME = '00000000-0000-4000-8000-000000000001';
const OLD = '00000000-0000-4000-8000-000000000002';
const NOW = new Date(2026, 11, 11, 15, 0);

function project(id: string, name: string, archived = false): Project {
  return {
    id,
    name,
    icon: '',
    archivedAt: archived ? '2026-12-01T00:00:00.000Z' : null,
  } as Project;
}

function run(at: number, fields: Partial<AgentRun> = {}): AgentRun {
  const time = new Date(NOW.getTime() - at * 3_600_000).toISOString();
  return {
    id: `00000000-0000-4000-9000-${String(at).padStart(12, '0')}`,
    projectId: GAME,
    taskId: null,
    folder: '/work/game',
    title: `Run ${at}`,
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    status: 'done',
    sessionId: null,
    where: 'computer',
    cloudUrl: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: time,
    updatedAt: time,
    endedAt: time,
    ...fields,
  };
}

function setup(runs: AgentRun[], { selected }: { selected?: string } = {}) {
  const list = new RunList();
  for (const each of runs) list.put(each);
  const found: { hits: string[] } = { hits: [] };
  const call = vi.fn<(method: string, params?: unknown) => Promise<unknown>>(
    async (method) => {
      if (method === 'runs.search')
        return found.hits.map((id): RunSearchHit => ({
          id,
          title: '',
          projectId: GAME,
          connection: 'claude',
          status: 'done',
          review: null,
          createdAt: NOW.toISOString(),
          snippet: '',
        }));
      return runs;
    },
  );
  const onError = vi.fn();
  const context = {
    api: {
      call,
      copyText: () => Promise.resolve(),
      onHostEvent: () => () => {},
      watchRuns: () => {},
    },
    list,
    prompts: {} as SavedPrompts,
    projects: () => [project(GAME, 'Game')],
    archivedProjects: () => [project(OLD, 'Old', true)],
    selectedProject: () => selected,
    onNotice: () => {},
    onError,
    visible: true,
    connected: true,
    selected: undefined,
    schedules: false,
  } as unknown as RunsContext;
  const area = document.createElement('div');
  const pane = createRunListPane({
    context,
    area,
    select: () => {},
    startNew: () => {},
    loaded: () => {},
  });
  area.append(pane.element);
  document.body.append(area);
  pane.render();
  const root = pane.element;
  const titles = () =>
    [...root.querySelectorAll('.runs-item-title')].map(
      (title) => title.textContent,
    );
  const box = root.querySelector<HTMLInputElement>('.runs-find')!;
  const picker = (label: string) =>
    root.querySelector<HTMLButtonElement & { value: string }>(
      `[aria-label="${label}"]`,
    )!;
  const pick = (label: string, value: string) => {
    const menu = picker(label);
    menu.value = value;
    menu.dispatchEvent(new Event('change'));
  };
  const chips = () =>
    [...root.querySelectorAll('.filter-chip')].map((chip) => chip.textContent);
  const summary = () => root.querySelector('.runs-filter-summary')!.textContent;
  const type = async (words: string) => {
    box.value = words;
    box.dispatchEvent(new Event('input'));
    await vi.runAllTimersAsync();
  };
  return {
    pane,
    context,
    root,
    titles,
    pick,
    picker,
    chips,
    summary,
    type,
    found,
    call,
    onError,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.replaceChildren();
});

describe('the run list’s filters', () => {
  it('keeps to an agent, a state and when runs started, with a chip each', () => {
    const t = setup([
      run(1, { connection: 'codex', harness: 'codex' }),
      run(2, { status: 'failed' }),
      run(3, { status: 'interrupted' }),
      run(30),
      run(24 * 10),
    ]);
    t.pick('Filter by agent', 'codex');
    expect(t.titles()).toEqual(['Run 1']);
    expect(t.chips()).toEqual(['Codex']);
    t.pick('Filter by agent', 'any');
    t.pick('Filter by state', 'failed');
    // Failed takes in runs the host stopped.
    expect(t.titles()).toEqual(['Run 2', 'Run 3']);
    expect(t.summary()).toBe('Showing 2 of 5 runs');
    t.pick('Filter by state', 'any');
    t.pick('Filter by when they started', 'today');
    expect(t.titles()).toEqual(['Run 1', 'Run 2', 'Run 3']);
    t.pick('Filter by when they started', 'week');
    expect(t.titles()).toEqual(['Run 1', 'Run 2', 'Run 3', 'Run 30']);
    expect(t.chips()).toEqual(['Past 7 days']);
  });

  it('finds runs by the words the host matched, and searches again as runs change', async () => {
    const t = setup([run(1), run(2), run(3)]);
    t.found.hits = [run(2).id];
    await t.type('gravity');
    expect(t.call).toHaveBeenCalledWith('runs.search', {
      query: 'gravity',
      limit: 2000,
    });
    expect(t.titles()).toEqual(['Run 2']);
    t.found.hits = [run(2).id, run(3).id];
    t.pane.filtering.runChanged();
    await vi.runAllTimersAsync();
    expect(t.titles()).toEqual(['Run 2', 'Run 3']);
    await t.type('');
    expect(t.titles()).toEqual(['Run 1', 'Run 2', 'Run 3']);
  });

  it('reveals and focuses the opened run hidden by saved filters, even far down the list', async () => {
    localStorage.setItem(RUN_FILTERS_KEY, JSON.stringify({ state: 'failed' }));
    const t = setup([
      run(1, { status: 'failed' }),
      ...Array.from({ length: 300 }, (_, i) => run(i + 2)),
    ]);
    const note = 'This run is hidden by your filters';
    expect(t.root.textContent).not.toContain(note);
    t.context.selected = run(1).id;
    t.pane.render();
    expect(t.root.textContent).not.toContain(note);
    t.context.selected = run(301).id;
    t.pane.render();
    expect(t.root.textContent).toContain(note);
    expect(t.titles()).toEqual(['Run 1']);
    const clear = [...t.root.querySelectorAll('button')].find(
      (button) => button.textContent === 'Clear filters',
    )!;
    clear.focus();
    clear.click();
    await vi.runAllTimersAsync();
    expect(t.root.textContent).not.toContain(note);
    expect(t.chips()).toEqual([]);
    const current = t.root.querySelector('[aria-current="true"]');
    expect(current?.getAttribute('data-run-id')).toBe(run(301).id);
    expect(document.activeElement).toBe(current);
  });

  it('waits for search results and only offers to reveal runs in the unfiltered list', async () => {
    const t = setup([run(1), run(2, { projectId: OLD })]);
    t.context.selected = run(1).id;
    const note = 'This run is hidden by your filters';
    const pending = t.type('gravity');
    expect(t.root.textContent).not.toContain(note);
    await pending;
    expect(t.root.textContent).toContain(note);
    expect(
      [...t.root.querySelectorAll('button')].filter(
        (button) => button.textContent === 'Clear filters',
      ),
    ).toHaveLength(1);
    t.call.mockRejectedValueOnce(new Error('host gone'));
    await t.type('other');
    expect(t.root.textContent).not.toContain(note);
    t.context.selected = run(2).id;
    await t.type('gravity');
    expect(t.root.textContent).not.toContain(note);
  });

  it('says when nothing matches, and Clear filters brings every run back', async () => {
    const t = setup([run(1), run(2)]);
    t.pick('Filter by state', 'waiting');
    const empty = t.root.querySelector('.empty-state:not([hidden])')!;
    expect(empty.textContent).toContain('No runs match these filters.');
    empty.querySelector('button')!.click();
    await vi.runAllTimersAsync();
    expect(t.titles()).toEqual(['Run 1', 'Run 2']);
    expect(t.chips()).toEqual([]);
    expect(document.activeElement).toBe(t.root.querySelector('.runs-find'));
  });

  it('says when the words could not be searched, and tries again', async () => {
    const t = setup([run(1)]);
    t.call.mockRejectedValueOnce(new Error('host gone'));
    await t.type('gravity');
    // Said in the list, not in a notice as well.
    expect(t.onError).not.toHaveBeenCalled();
    const empty = t.root.querySelector('.empty-state:not([hidden])')!;
    expect(empty.textContent).toContain('Runs could not be searched.');
    t.found.hits = [run(1).id];
    empty.querySelector('button')!.click();
    await vi.runAllTimersAsync();
    expect(t.titles()).toEqual(['Run 1']);
    // The button went with the list drawn: the keyboard is in the box.
    expect(document.activeElement).toBe(t.root.querySelector('.runs-find'));
  });

  it('shows nothing until the words have an answer, and an older answer never wins', async () => {
    const t = setup([run(1), run(2)]);
    const answers: ((ids: string[]) => void)[] = [];
    t.call.mockImplementation(
      (method) =>
        new Promise((resolve) => {
          answers.push((ids) =>
            resolve(
              ids.map((id) => ({
                id,
                title: '',
                projectId: GAME,
                connection: 'claude',
                status: 'done',
                review: null,
                createdAt: NOW.toISOString(),
                snippet: '',
              })),
            ),
          );
          void method;
        }),
    );
    await t.type('jump');
    expect(t.titles()).toEqual([]);
    expect(t.summary()).toBe('Searching…');
    await t.type('menu');
    // The answer for "menu" comes first, then the older one for "jump".
    answers[1]!([run(2).id]);
    await vi.runAllTimersAsync();
    answers[0]!([run(1).id]);
    await vi.runAllTimersAsync();
    expect(t.titles()).toEqual(['Run 2']);
    expect(t.summary()).toBe('Showing 1 of 2 runs');
  });

  it('drops an answer that lands after the view was left', async () => {
    const t = setup([run(1), run(2)]);
    let answer: ((value: unknown) => void) | undefined;
    t.call.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    await t.type('jump');
    t.pane.cancel();
    answer!([]);
    await vi.runAllTimersAsync();
    expect(t.summary()).toBe('Searching…');
  });

  it('keeps the filters and words for the next launch', async () => {
    const first = setup([run(1)]);
    first.pick('Filter by state', 'done');
    await first.type('jump');
    document.body.replaceChildren();
    const next = setup([run(1)]);
    expect(next.chips()).toEqual(['Done']);
    expect(next.root.querySelector<HTMLInputElement>('.runs-find')!.value).toBe(
      'jump',
    );
  });

  it('drops a stored filter this build does not know', () => {
    localStorage.setItem(
      RUN_FILTERS_KEY,
      JSON.stringify({ state: 'sleeping', agent: 'codex', words: 4 }),
    );
    const t = setup([run(1, { connection: 'codex', harness: 'codex' })]);
    expect(t.chips()).toEqual(['Codex']);
  });

  it('leaves archived projects’ runs out of All projects, and offers a project filter there only', () => {
    const runs = [
      run(1),
      run(2, { projectId: OLD }),
      run(3, { projectId: null }),
    ];
    const all = setup(runs);
    expect(all.titles()).toEqual(['Run 1', 'Run 3']);
    all.pick('Filter by project', 'none');
    expect(all.titles()).toEqual(['Run 3']);
    expect(all.chips()).toEqual(['No project']);
    // Counted among the runs All projects lists.
    expect(all.summary()).toBe('Showing 1 of 2 runs');
    document.body.replaceChildren();
    // The sidebar's project narrows instead; the stored filter waits.
    const one = setup(runs, { selected: OLD });
    expect(one.titles()).toEqual(['Run 2']);
    expect(one.picker('Filter by project').hidden).toBe(true);
    expect(one.chips()).toEqual([]);
  });
});
