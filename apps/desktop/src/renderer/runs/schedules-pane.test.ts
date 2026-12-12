// @vitest-environment happy-dom
import type { HostEvent, Project, RunSchedule } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { createRunsView, RUN_KEY } from './runs-view.ts';
import { withSchedule } from './parts/schedules-pane.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const SCHEDULE = '00000000-0000-4000-8000-0000000000d1';
const RUN = '00000000-0000-4000-8000-0000000000a1';

const project = {
  id: PROJECT,
  name: 'Game',
  icon: null,
  folders: [{ path: '/work/game', missing: false }],
} as unknown as Project;

function makeSchedule(fields: Partial<RunSchedule> = {}): RunSchedule {
  return {
    id: SCHEDULE,
    projectId: PROJECT,
    folder: null,
    prompt: 'Triage new issues',
    title: 'Triage new issues',
    harness: 'claude',
    model: null,
    permissionMode: 'plan',
    queue: false,
    when: { repeat: 'weekdays', weekday: null, time: '08:00' },
    archivedProject: null,
    paused: false,
    nextRunAt: '2026-12-11T07:00:00.000Z',
    lastRunId: null,
    lastRunAt: null,
    problem: null,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    ...fields,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(
  listed: RunSchedule[] = [makeSchedule()],
  selected: string | undefined = PROJECT,
) {
  document.body.innerHTML = '<section id="runs" hidden></section>';
  localStorage.clear();
  const root = document.querySelector<HTMLElement>('#runs')!;
  const state = {
    schedules: listed,
    /** While set, creating a schedule waits for it. */
    gate: undefined as Promise<void> | undefined,
  };
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  const api = {
    call: vi.fn((method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params });
      switch (method) {
        case 'runs.list':
          return Promise.resolve([]);
        case 'runs.models':
          return Promise.resolve({ models: [{ id: 'opus', label: 'Opus' }] });
        case 'runs.queueLimit':
          return Promise.resolve({ limit: 1 });
        case 'runs.get':
          return Promise.resolve({
            run: {
              id: RUN,
              projectId: PROJECT,
              taskId: null,
              folder: '/work/game',
              title: 'Triage new issues',
              harness: 'claude',
              model: null,
              permissionMode: 'plan',
              status: 'done',
              sessionId: null,
              error: null,
              costUsd: null,
              pending: [],
              branch: null,
              review: null,
              pullRequestUrl: null,
              pairedWith: null,
              told: null,
              toldDismissed: null,
              createdAt: '2026-12-11T07:00:00.000Z',
              updatedAt: '2026-12-11T07:01:00.000Z',
              endedAt: '2026-12-11T07:01:00.000Z',
            },
            events: [],
            more: false,
            files: [],
          });
        case 'schedules.list':
          return Promise.resolve(state.schedules);
        case 'prompts.list':
          return Promise.resolve([]);
        case 'schedules.create':
          return (state.gate ?? Promise.resolve()).then(() =>
            makeSchedule({ ...params, title: String(params['prompt']) }),
          );
        case 'schedules.update':
          return Promise.resolve(
            makeSchedule({ ...params, title: String(params['prompt']) }),
          );
        case 'schedules.setPaused':
          return Promise.resolve(
            makeSchedule({ paused: params['paused'] as boolean }),
          );
        case 'schedules.delete':
          return Promise.resolve(null);
        case 'projects.runNotes':
          return Promise.resolve([]);
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchRuns: vi.fn(),
  };
  const notices: string[] = [];
  const view = createRunsView({
    root,
    api: api as never,
    projects: () => [project],
    selectedProject: () => selected,
    editProjects: vi.fn(),
    openSettings: vi.fn(),
    onNotice: (text) => notices.push(text),
    onError: (error) => {
      throw error;
    },
  });
  view.setConnected(true);
  const q = <T extends Element = HTMLElement>(selector: string) =>
    root.querySelector<T & HTMLElement>(selector)!;
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { root, view, calls, state, notices, q, emit };
}

async function openSchedules(t: ReturnType<typeof setup>) {
  await t.view.show();
  t.q<HTMLButtonElement>('.runs-schedules').click();
  await flush();
}

const rows = (t: ReturnType<typeof setup>) =>
  [...t.root.querySelectorAll('.schedule-row')].map((row) =>
    [...row.querySelectorAll('.runs-item-title, .runs-item-meta')].map(
      (part) => part.textContent,
    ),
  );

beforeEach(() => {
  localStorage.removeItem(RUN_KEY);
});

describe('schedules in Agent runs', () => {
  it('lists each schedule with when it runs', async () => {
    const t = setup([
      makeSchedule(),
      makeSchedule({
        id: '00000000-0000-4000-8000-0000000000d2',
        title: 'Plan the week',
        harness: 'codex',
        when: { repeat: 'weekly', weekday: 1, time: '07:30' },
        paused: true,
        nextRunAt: null,
        problem: 'The folder /work/game is not there',
      }),
    ]);
    await openSchedules(t);
    expect(rows(t)).toEqual([
      [
        'Triage new issues',
        'Weekdays at 08:00 · Claude Code · Game',
        expect.stringMatching(/^Next /),
      ],
      ['Plan the week', 'Every Monday at 07:30 · Codex · Game', 'Paused'],
    ]);
    expect(t.q('.schedule-problem').textContent).toBe(
      'Last time it could not start: The folder /work/game is not there',
    );
    expect(t.q('.schedule-row').textContent).not.toContain('Last run');
  });

  it('shows why an archived schedule is paused until its project returns', async () => {
    const t = setup();
    await openSchedules(t);
    t.state.schedules = [
      makeSchedule({ archivedProject: 'Game', paused: true, nextRunAt: null }),
    ];
    t.emit({ type: 'event', event: 'schedules.changed', data: {} });
    await flush();
    expect(t.q('.schedule-next').textContent).toBe('Paused, archived project');
    expect(t.q<HTMLButtonElement>('[data-action="pause"]').disabled).toBe(true);
    t.state.schedules = [makeSchedule()];
    t.emit({ type: 'event', event: 'schedules.changed', data: {} });
    await flush();
    expect(t.q('.schedule-next').textContent).toMatch(/^Next /);
    expect(t.q<HTMLButtonElement>('[data-action="pause"]').disabled).toBe(
      false,
    );
  });

  it('says so when there are none', async () => {
    const t = setup([]);
    await openSchedules(t);
    expect(t.q('.schedules .empty-state').hidden).toBe(false);
    expect(rows(t)).toEqual([]);
  });

  it('adds a weekly schedule from the form', async () => {
    const t = setup([]);
    await openSchedules(t);
    t.q<HTMLButtonElement>('.schedule-new').click();
    const form = t.q<HTMLFormElement>('.schedule-form');
    expect(form.querySelector('h2')?.textContent).toBe('New schedule');
    const repeat = t.q<Picker>('.schedule-repeat');
    const dayField = t.q('.schedule-day').closest('label')!;
    expect(dayField.hidden).toBe(true);
    repeat.value = 'weekly';
    repeat.dispatchEvent(new Event('change'));
    expect(dayField.hidden).toBe(false);
    t.q<Picker>('.schedule-day').value = '5';
    t.q<HTMLInputElement>('.schedule-time').value = '17:15';
    t.q<HTMLInputElement>('.schedule-queue input').checked = true;
    t.q<HTMLTextAreaElement>('.new-run-prompt').value =
      '  Write the changelog ';
    form.requestSubmit();
    await flush();
    expect(
      t.calls.find((c) => c.method === 'schedules.create')?.params,
    ).toEqual({
      projectId: PROJECT,
      folder: null,
      prompt: 'Write the changelog',
      harness: 'claude',
      model: null,
      permissionMode: 'acceptEdits',
      queue: true,
      when: { repeat: 'weekly', weekday: 5, time: '17:15' },
    });
    // Back on the list, with the new schedule in it.
    expect(rows(t).map(([title]) => title)).toEqual(['Write the changelog']);
    expect(t.notices[0]).toMatch(/^Schedule saved\. Next /);
  });

  it('offers Add schedule under All projects too', async () => {
    const t = setup([], undefined);
    await openSchedules(t);
    t.q<HTMLButtonElement>('.schedule-new').click();
    expect(t.q<Picker>('.new-run-project').value).toBe(PROJECT);
    expect(t.q<HTMLButtonElement>('.schedule-save').disabled).toBe(false);
  });

  it('edits a schedule with its own fields filled in', async () => {
    const t = setup([makeSchedule({ harness: 'claude', model: 'old-model' })]);
    await openSchedules(t);
    t.q<HTMLButtonElement>('[data-action="edit"]').click();
    await flush();
    expect(t.q('.schedule-form h2').textContent).toBe('Edit schedule');
    expect(t.q<HTMLTextAreaElement>('.new-run-prompt').value).toBe(
      'Triage new issues',
    );
    expect(t.q<Picker>('.new-run-mode').value).toBe('plan');
    expect(t.q<HTMLInputElement>('.schedule-time').value).toBe('08:00');
    // A model the agent no longer lists stays picked.
    expect(t.q<Picker>('.new-run-model').value).toBe('old-model');
    t.q<HTMLInputElement>('.schedule-time').value = '09:45';
    t.q<HTMLFormElement>('.schedule-form').requestSubmit();
    await flush();
    expect(
      t.calls.find((c) => c.method === 'schedules.update')?.params,
    ).toMatchObject({
      id: SCHEDULE,
      model: 'old-model',
      when: { repeat: 'weekdays', weekday: null, time: '09:45' },
    });
    // Focus goes back to the row's Edit button.
    expect(document.activeElement?.getAttribute('data-action')).toBe('edit');
  });

  it("asks for a project when the schedule's own can no longer run", async () => {
    const t = setup([
      makeSchedule({ projectId: '00000000-0000-4000-8000-000000000009' }),
    ]);
    await openSchedules(t);
    t.q<HTMLButtonElement>('[data-action="edit"]').click();
    expect(t.q('.schedule-unmatched').hidden).toBe(false);
    expect(t.q<HTMLButtonElement>('.schedule-save').disabled).toBe(true);
    const projects = t.q<Picker>('.new-run-project');
    projects.dispatchEvent(new Event('change'));
    expect(t.q('.schedule-unmatched').hidden).toBe(true);
    expect(t.q<HTMLButtonElement>('.schedule-save').disabled).toBe(false);
  });

  it('keeps the user on a form opened while an older save was on its way', async () => {
    const t = setup();
    await openSchedules(t);
    let answer!: () => void;
    t.state.gate = new Promise<void>((resolve) => (answer = resolve));
    const create = t.calls.length;
    t.q<HTMLButtonElement>('.schedule-new').click();
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'First';
    t.q<HTMLFormElement>('.schedule-form').requestSubmit();
    await flush();
    expect(t.calls.length).toBeGreaterThan(create);
    // Cancel, then edit another schedule while the first save is out.
    t.q<HTMLButtonElement>(
      '.schedule-form .new-run-actions button.quiet',
    ).click();
    t.q<HTMLButtonElement>('[data-action="edit"]').click();
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Typing';
    expect(t.q<HTMLButtonElement>('.schedule-save').disabled).toBe(false);
    answer();

    await flush();
    expect(
      t.q<HTMLTextAreaElement>('.schedule-form .new-run-prompt').value,
    ).toBe('Typing');
    expect(t.notices).toEqual([]);
  });

  it('saves Default when the user picks it over the saved model', async () => {
    const t = setup([makeSchedule({ model: 'old-model' })]);
    await openSchedules(t);
    t.q<HTMLButtonElement>('[data-action="edit"]').click();
    const model = t.q<Picker>('.new-run-model');
    model.value = '';
    model.dispatchEvent(new Event('change'));
    // The model list arrives after the pick.
    await flush();
    expect(model.value).toBe('');
    t.q<HTMLFormElement>('.schedule-form').requestSubmit();
    await flush();
    expect(
      t.calls.find((c) => c.method === 'schedules.update')?.params,
    ).toMatchObject({ model: null });
  });

  it('pauses and deletes a schedule', async () => {
    const t = setup();
    await openSchedules(t);
    t.q<HTMLButtonElement>('[data-action="pause"]').click();
    await flush();
    expect(t.calls.at(-1)).toEqual({
      method: 'schedules.setPaused',
      params: { id: SCHEDULE, paused: true },
    });
    expect(rows(t)[0]?.[2]).toBe('Paused');
    expect(t.q('[data-action="pause"]').textContent).toBe('Resume');
    const remove = t.q<HTMLButtonElement>('[data-action="delete"]');
    remove.click();
    expect(t.calls.at(-1)?.method).toBe('schedules.setPaused');
    remove.click();
    await flush();
    expect(t.calls.at(-1)?.method).toBe('schedules.delete');
    expect(rows(t)).toEqual([]);
  });

  it('reloads when the host says schedules changed, and opens the last run', async () => {
    const t = setup();
    await openSchedules(t);
    t.state.schedules = [makeSchedule({ lastRunId: RUN })];
    t.emit({ type: 'event', event: 'schedules.changed', data: {} });
    await flush();
    const last = t.q<HTMLButtonElement>('[data-action="last"]');
    expect(last.textContent).toBe('Last run');
    last.click();
    expect(t.view.shownRun).toBe(RUN);
    expect(t.root.querySelector('.schedules')).toBeNull();
  });

  it('holds a redraw while Delete waits for its second press', async () => {
    const t = setup();
    await openSchedules(t);
    const remove = t.q<HTMLButtonElement>('[data-action="delete"]');
    remove.focus();
    remove.click();
    t.state.schedules = [makeSchedule({ title: 'Renamed' })];
    t.emit({ type: 'event', event: 'schedules.changed', data: {} });
    await flush();
    expect(t.q('[data-action="delete"]')).toBe(remove);
    remove.blur();
    await flush();
    expect(rows(t)[0]?.[0]).toBe('Renamed');
  });
});

describe('withSchedule', () => {
  it('replaces a schedule in place, or adds it at the end', () => {
    const first = makeSchedule();
    const second = makeSchedule({ id: '00000000-0000-4000-8000-0000000000d2' });
    const changed = { ...first, paused: true };
    expect(withSchedule([first, second], changed)).toEqual([changed, second]);
    expect(withSchedule([first], second)).toEqual([first, second]);
  });
});
