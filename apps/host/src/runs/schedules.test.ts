import {
  RpcMethods,
  type AgentRun,
  type HostEvent,
  type RpcInput,
  type RpcResult,
  type RpcParams,
} from '@ariadne/contracts';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { scheduleFeature } from './schedule-rpc.ts';
import type { AgentRuns } from './runs.ts';
import {
  assistant,
  create,
  database,
  fakeClaude,
  folder,
  projectId,
  projects,
  settled,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

type Method =
  | 'schedules.list'
  | 'schedules.create'
  | 'schedules.update'
  | 'schedules.setPaused'
  | 'schedules.delete';

/** The clock the schedules read: 2026-12-10, a Thursday, local time. */
let clock: Date;
const at = (day: number, hours: number, minutes = 0, seconds = 0) =>
  new Date(2026, 11, day, hours, minutes, seconds);
let heard: HostEvent[];
let runs: AgentRuns;
let feature: ReturnType<typeof scheduleFeature>;

function open(agentRuns: Pick<AgentRuns, 'start'> = runs) {
  feature = scheduleFeature(
    {
      db: database.db,
      workspace: { projects },
      clients: { broadcast: (event) => heard.push(event) },
    },
    agentRuns,
    { now: () => clock, timers: false },
  );
  return feature;
}

/** Calls a handler the way the server does: params through the contract. */
async function call<M extends Method>(
  method: M,
  params: RpcInput<M>,
): Promise<RpcResult<M>> {
  const parsed = RpcMethods[method].params.parse(params) as RpcParams<M>;
  const handler: (
    params: RpcParams<M>,
    connection: never,
  ) => RpcResult<M> | Promise<RpcResult<M>> = feature.handlers[method];
  return handler(parsed, undefined as never);
}

const daily = (time: string) =>
  ({ repeat: 'daily', weekday: null, time }) as const;

function newSchedule(fields: Partial<RpcInput<'schedules.create'>> = {}) {
  return call('schedules.create', {
    projectId,
    folder: null,
    prompt: 'Triage new issues\nLabel each one.',
    harness: 'claude',
    model: null,
    permissionMode: 'plan',
    queue: false,
    when: daily('09:00'),
    ...fields,
  });
}

beforeEach(() => {
  clock = at(10, 8, 58);
  heard = [];
  runs = create(fakeClaude(() => [assistant({ type: 'text', text: 'Done' })]));
  open();
});

describe('schedules', () => {
  it('starts a run at its time, once, and a paused one never', async () => {
    const triage = await newSchedule();
    const paused = await newSchedule({ prompt: 'Write the changelog' });
    await call('schedules.setPaused', { id: paused.id, paused: true });
    expect(triage.title).toBe('Triage new issues');
    expect(triage.nextRunAt).toBe(at(10, 9).toISOString());

    clock = at(10, 8, 59, 50);
    await feature.scheduler.check();
    expect(runs.list()).toEqual([]);

    clock = at(10, 9, 0, 10);
    heard = [];
    await feature.scheduler.check();
    await feature.scheduler.check();
    const started = runs.list();
    expect(started.map((run) => run.title)).toEqual(['Triage new issues']);
    const [run] = started as [AgentRun];
    expect(run).toMatchObject({
      projectId,
      folder,
      harness: 'claude',
      permissionMode: 'plan',
    });
    expect(await settled(runs, run.id)).toMatchObject({ status: 'done' });
    const [after, stillPaused] = await call('schedules.list', {});
    expect(after).toMatchObject({
      lastRunId: run.id,
      lastRunAt: clock.toISOString(),
      nextRunAt: at(11, 9).toISOString(),
      problem: null,
    });
    expect(stillPaused).toMatchObject({ paused: true, nextRunAt: null });
    expect(heard).toContainEqual({
      type: 'event',
      event: 'schedules.changed',
      data: {},
    });
  });

  it('starts once at the next start for times missed while off', async () => {
    await newSchedule();
    // The computer was off from Thursday to Sunday morning.
    clock = at(13, 10);
    open();
    await feature.scheduler.check();
    await feature.scheduler.check();
    expect(runs.list()).toHaveLength(1);
    const [schedule] = await call('schedules.list', {});
    expect(schedule?.nextRunAt).toBe(at(14, 9).toISOString());
  });

  it('skips the times a schedule was paused through', async () => {
    const { id } = await newSchedule();
    await call('schedules.setPaused', { id, paused: true });
    clock = at(10, 12);
    const resumed = await call('schedules.setPaused', { id, paused: false });
    expect(resumed.nextRunAt).toBe(at(11, 9).toISOString());
    await feature.scheduler.check();
    expect(runs.list()).toEqual([]);
  });

  it('skips archived times and restores only schedules that were on', async () => {
    const active = await newSchedule();
    const off = await newSchedule({ prompt: 'Manual pause' });
    await call('schedules.setPaused', { id: off.id, paused: true });
    heard = [];
    projects.update(projectId, { archived: true });
    expect(heard.map((e) => e.event)).toEqual(['schedules.changed']);
    expect((await call('schedules.list', {}))[0]).toMatchObject({
      paused: true,
      archivedProject: projects.get(projectId).name,
      nextRunAt: null,
    });
    await expect(
      call('schedules.setPaused', { id: active.id, paused: false }),
    ).rejects.toThrow('archived');
    await expect(newSchedule()).rejects.toThrow('archived');
    await feature.close!();
    clock = at(12, 12);
    open();
    await feature.scheduler.check();
    expect(runs.list()).toEqual([]);
    expect((await call('schedules.list', {}))[0]?.problem).toBeNull();

    heard = [];
    projects.update(projectId, { archived: false });
    expect(heard.map((e) => e.event)).toEqual(['schedules.changed']);
    expect(await call('schedules.list', {})).toMatchObject([
      {
        paused: false,
        archivedProject: null,
        nextRunAt: at(13, 9).toISOString(),
      },
      { paused: true, nextRunAt: null },
    ]);
    await feature.scheduler.check();
    expect(runs.list()).toEqual([]);
    clock = at(13, 9);
    await feature.scheduler.check();
    expect(runs.list().map((run) => run.title)).toEqual([active.title]);
  });

  it('suspends an overdue schedule already archived when the host opens', async () => {
    await newSchedule();
    await feature.close!();
    projects.update(projectId, { archived: true });
    clock = at(12, 12);
    open();
    await feature.scheduler.check();
    expect(await call('schedules.list', {})).toMatchObject([
      { paused: true, nextRunAt: null, problem: null, lastRunId: null },
    ]);
  });

  it('moves the next run when its time changes', async () => {
    const { id } = await newSchedule();
    const weekly = await call('schedules.update', {
      id,
      projectId,
      folder: null,
      prompt: 'Plan the week',
      harness: 'codex',
      model: null,
      permissionMode: 'ask',
      queue: false,
      when: { repeat: 'weekly', weekday: 1, time: '07:30' },
    });
    expect(weekly).toMatchObject({
      title: 'Plan the week',
      harness: 'codex',
      nextRunAt: at(14, 7, 30).toISOString(),
    });
    await call('schedules.delete', { id });
    expect(await call('schedules.list', {})).toEqual([]);
  });

  it('says why a run could not start, and tries again next time', async () => {
    await newSchedule();
    rmSync(folder, { recursive: true });
    clock = at(10, 9, 0, 5);
    await feature.scheduler.check();
    expect(runs.list()).toEqual([]);
    const [schedule] = await call('schedules.list', {});
    expect(schedule).toMatchObject({
      problem: `The folder ${folder} is not there`,
      nextRunAt: at(11, 9).toISOString(),
      lastRunId: null,
    });
  });

  it('refuses a schedule that could never start', async () => {
    await expect(
      newSchedule({ folder: join(folder, '..', 'elsewhere') }),
    ).rejects.toThrow('That folder is not linked to this project');
    const empty = projects.create('Notes', '', []).id;
    await expect(newSchedule({ projectId: empty })).rejects.toThrow(
      'Link a folder to this project first',
    );
    expect(() =>
      RpcMethods['schedules.create'].params.parse({
        projectId,
        folder: null,
        prompt: 'Go',
        harness: 'claude',
        model: null,
        permissionMode: 'ask',
        queue: false,
        when: { repeat: 'weekly', weekday: null, time: '09:00' },
      }),
    ).toThrow('A weekly schedule needs a day');
  });

  it('deletes a project’s schedules with it', async () => {
    await newSchedule();
    projects.delete(projectId);
    expect(await call('schedules.list', {})).toEqual([]);
  });

  it('leaves a schedule changed during a check for its new time', async () => {
    let release!: () => void;
    const first = new Promise<void>((resolve) => (release = resolve));
    const started: string[] = [];
    open({
      start: async ({ prompt }) => {
        if (started.length === 0) await first;
        started.push(prompt);
        return runs.start({ projectId, prompt, permissionMode: 'plan' });
      },
    });
    await newSchedule({ prompt: 'Triage' });
    const moved = await newSchedule({ prompt: 'Changelog' });
    const edited = await newSchedule({ prompt: 'Old words' });
    clock = at(10, 9, 0, 5);
    const check = feature.scheduler.check();
    await Promise.resolve();
    // While the first run starts, one moves to the evening, one is reworded.
    const fields = {
      projectId,
      folder: null,
      harness: 'claude',
      model: null,
      permissionMode: 'plan',
      queue: false,
    } as const;
    await call('schedules.update', {
      id: moved.id,
      ...fields,
      prompt: 'Changelog',
      when: daily('18:00'),
    });
    await call('schedules.update', {
      id: edited.id,
      ...fields,
      prompt: 'New words',
      when: daily('09:00'),
    });
    release();
    await check;
    // Saving moved both on: the reworded one to tomorrow at 09:00.
    expect(started).toEqual(['Triage']);
    const after = await call('schedules.list', {});
    expect(after.map((s) => s.nextRunAt)).toEqual([
      at(11, 9).toISOString(),
      at(10, 18).toISOString(),
      at(11, 9).toISOString(),
    ]);
  });

  it('waits for a run being started when the host stops', async () => {
    let release!: () => void;
    const starting = new Promise<void>((resolve) => (release = resolve));
    const started: string[] = [];
    open({
      start: async ({ prompt }) => {
        await starting;
        started.push(prompt);
        return runs.start({ projectId, prompt, permissionMode: 'plan' });
      },
    });
    await newSchedule();
    clock = at(10, 9, 0, 5);
    const check = feature.scheduler.check();
    let closed = false;
    const closing = feature.close!().then(() => (closed = true));
    await Promise.resolve();
    expect(closed).toBe(false);
    release();
    await Promise.all([check, closing]);
    expect(started).toHaveLength(1);
    const [schedule] = await call('schedules.list', {});
    expect(schedule?.lastRunId).not.toBeNull();
  });
});
