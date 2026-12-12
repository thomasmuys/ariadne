import {
  RpcMethods,
  type HostEvent,
  type RpcInput,
  type RpcParams,
  type RpcResult,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { openWorkspace } from '../workspace.ts';
import { taskFeature } from './rpc.ts';

type Method = 'tasks.create' | 'tasks.setFields' | 'tasks.move';

let database: OpenedDatabase;
let feature: ReturnType<typeof taskFeature>;
let heard: HostEvent[];
/** The clock reminders read: Thursday 10 December 2026, 14:00 UTC. */
let clock: Date;

beforeEach(() => {
  database = openDatabase(':memory:');
  heard = [];
  clock = new Date('2026-12-10T14:00:00.000Z');
  feature = taskFeature(
    {
      db: database.db,
      workspace: openWorkspace(database.db, {}),
      clients: { broadcast: (event) => heard.push(event) },
    },
    { now: () => clock, timers: false },
  );
});
afterEach(async () => {
  await feature.close?.();
  database.close();
});

/** Calls a handler the way the server does: params through the contract. */
async function call<
  M extends Method | 'tasks.takeReminders' | 'tasks.nextReminder',
>(method: M, params: RpcInput<M>): Promise<RpcResult<M>> {
  const parsed = RpcMethods[method].params.parse(params) as RpcParams<M>;
  const handler: (
    params: RpcParams<M>,
    connection: never,
  ) => RpcResult<M> | Promise<RpcResult<M>> = feature.handlers[method];
  return handler(parsed, undefined as never);
}

const take = () => call('tasks.takeReminders', undefined);
const dueEvents = () =>
  heard.filter((event) => event.event === 'tasks.remindersDue').length;

async function reminded(title: string, remindAt: string) {
  const task = await call('tasks.create', { title });
  return call('tasks.setFields', { id: task.id, remindAt });
}

describe('task reminders', () => {
  it('keeps a reminder as a UTC time and clears it with null', async () => {
    const task = await reminded('Call the printer', '2026-12-10T16:30:00Z');
    expect(task.remindAt).toBe('2026-12-10T16:30:00.000Z');
    const cleared = await call('tasks.setFields', {
      id: task.id,
      remindAt: null,
    });
    expect(cleared.remindAt).toBeNull();
  });

  it('refuses a time without its zone', () => {
    expect(
      RpcMethods['tasks.setFields'].params.safeParse({
        id: '00000000-0000-4000-8000-000000000001',
        remindAt: '2026-12-10T16:30',
      }).success,
    ).toBe(false);
  });

  it('says a reminder is due only once its time comes', async () => {
    await reminded('Call the printer', '2026-12-10T14:02:00.000Z');
    feature.reminders.check();
    expect(dueEvents()).toBe(0);
    clock = new Date('2026-12-10T14:02:00.000Z');
    feature.reminders.check();
    expect(dueEvents()).toBe(1);
  });

  it('hands each due reminder over once, and keeps later ones', async () => {
    const soon = await reminded('Call the printer', '2026-12-10T14:01:00Z');
    const later = await reminded('Send the invoice', '2026-12-11T08:00:00Z');
    clock = new Date('2026-12-10T14:01:30.000Z');
    heard = [];
    const due = await take();
    expect(due.map((task) => [task.title, task.remindAt])).toEqual([
      ['Call the printer', null],
    ]);
    expect(due[0]?.id).toBe(soon.id);
    // Every window shows the field cleared.
    expect(heard.map((event) => event.event)).toContain('tasks.changed');
    expect(await take()).toEqual([]);
    feature.reminders.check();
    expect(dueEvents()).toBe(0);
    const tasks = await feature.handlers['tasks.list'](
      undefined,
      undefined as never,
    );
    expect(tasks.find((task) => task.id === later.id)?.remindAt).toBe(
      '2026-12-11T08:00:00.000Z',
    );
  });

  it('fires a reminder missed while the app was closed at the next check', async () => {
    await reminded('Water the plants', '2026-12-09T09:00:00Z');
    feature.reminders.check();
    expect(dueEvents()).toBe(1);
    expect((await take()).map((task) => task.title)).toEqual([
      'Water the plants',
    ]);
  });

  it('drops the reminder of a task that is already done', async () => {
    const task = await reminded('Call the printer', '2026-12-10T14:00:00Z');
    await call('tasks.move', { id: task.id, status: 'done', index: 0 });
    heard = [];
    expect(await take()).toEqual([]);
    expect(heard.map((event) => event.event)).toEqual(['tasks.changed']);
    feature.reminders.check();
    expect(dueEvents()).toBe(0);
  });

  it('leaves the next copy of a repeating task without the reminder', async () => {
    const task = await reminded('Weekly review', '2026-12-10T15:00:00Z');
    await call('tasks.setFields', {
      id: task.id,
      dueDate: '2026-12-10',
      repeat: { rule: 'daily', from: 'due' },
    });
    const moved = await call('tasks.move', {
      id: task.id,
      status: 'done',
      index: 0,
    });
    const copy = moved.find((t) => t.id !== task.id);
    expect(copy?.title).toBe('Weekly review');
    expect(copy?.remindAt).toBeNull();
  });

  it('names the earliest reminder on a task that is not done', async () => {
    expect(await call('tasks.nextReminder', undefined)).toBeNull();
    await reminded('Water the plants', '2026-12-11T09:00:00Z');
    const done = await reminded('Call the printer', '2026-12-10T15:00:00Z');
    await reminded('Send the invoice', '2026-12-10T16:30:00Z');
    expect(await call('tasks.nextReminder', undefined)).toBe(
      '2026-12-10T15:00:00.000Z',
    );
    await call('tasks.move', { id: done.id, status: 'done', index: 0 });
    expect(await call('tasks.nextReminder', undefined)).toBe(
      '2026-12-10T16:30:00.000Z',
    );
  });
});
