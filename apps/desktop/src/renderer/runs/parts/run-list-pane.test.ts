// @vitest-environment happy-dom
import type { AgentRun } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { RunList } from '../state/run-list.ts';
import type { RunsContext } from './context.ts';
import { createRunListPane } from './run-list-pane.ts';
import type { SavedPrompts } from './saved-prompts.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';

function run(at: number, fields: Partial<AgentRun> = {}): AgentRun {
  const time = new Date(Date.UTC(2026, 11, 9, 9, 0, at)).toISOString();
  return {
    id: `00000000-0000-4000-9000-${String(at).padStart(12, '0')}`,
    projectId: PROJECT,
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

function setup(runs: AgentRun[]) {
  const list = new RunList();
  for (const each of runs) list.put(each);
  const context: RunsContext = {
    api: {
      call: () => Promise.reject(new Error('not in this test')),
      copyText: () => Promise.resolve(),
      onHostEvent: () => () => {},
      watchRuns: () => {},
    },
    list,
    // The list never reads saved prompts.
    prompts: {} as SavedPrompts,
    projects: () => [],
    archivedProjects: () => [],
    selectedProject: () => PROJECT,
    onNotice: () => {},
    onError: () => {},
    visible: true,
    connected: true,
    selected: undefined,
    schedules: false,
  };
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
  const titles = () =>
    [...pane.element.querySelectorAll('.runs-item-title')].map(
      (title) => title.textContent,
    );
  return { pane, titles };
}

afterEach(() => document.body.replaceChildren());

describe('the run list', () => {
  it('draws only the rows near the view of a long list', () => {
    const t = setup(Array.from({ length: 1000 }, (_, at) => run(at)));
    // Newest first.
    expect(t.titles()[0]).toBe('Run 999');
    expect(t.titles().length).toBeGreaterThan(5);
    expect(t.titles().length).toBeLessThan(200);
    const first = t.pane.element.querySelector('.runs-list li')!;
    expect(first.getAttribute('aria-setsize')).toBe('1000');
  });

  it('says when no run is left besides those to review', () => {
    const t = setup([run(1, { review: 'pending' })]);
    const headings = [...t.pane.element.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).toEqual(['To review (1)', 'Runs (0)']);
    expect(t.pane.element.querySelector('.runs-empty')!.textContent).toBe(
      'None.',
    );
  });
});
