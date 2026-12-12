import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import type { Workspace } from '../workspace.ts';
import type { AgentRuns } from './runs.ts';
import { Scheduler } from './schedules/scheduler.ts';
import { ScheduleStore } from './schedules/store.ts';

type ScheduleMethod = Extract<RpcMethodName, `schedules.${string}`>;

export interface ScheduleFeatureOptions {
  /** The clock; tests move it on. */
  now?: () => Date;
  /** Whether it checks on its own; tests call `check` instead. */
  timers?: boolean;
}

/**
 * Schedules: agent runs the host starts on its own at a set time, each
 * shown and notified like a run the user started.
 */
export function scheduleFeature(
  {
    db,
    workspace,
    clients,
  }: Pick<HostContext, 'db' | 'clients'> & {
    workspace: Pick<Workspace, 'projects'>;
  },
  agentRuns: Pick<AgentRuns, 'start'>,
  { now = () => new Date(), timers = true }: ScheduleFeatureOptions = {},
): HostFeature<ScheduleMethod> & { scheduler: Scheduler } {
  const store = new ScheduleStore({ db, projects: workspace.projects, now });
  const changed = () =>
    clients.broadcast({ type: 'event', event: 'schedules.changed', data: {} });
  const scheduler = new Scheduler({
    store,
    now,
    changed,
    start: (schedule) =>
      agentRuns.start({
        projectId: schedule.projectId,
        folder: schedule.folder ?? undefined,
        prompt: schedule.prompt,
        harness: schedule.harness,
        model: schedule.model ?? undefined,
        permissionMode: schedule.permissionMode,
        queue: schedule.queue,
      }),
  });
  const unsubscribe = workspace.projects.onChange(() => {
    if (store.syncProjects()) changed();
  });
  if (timers) scheduler.every();
  /** Runs a change, then tells every client, the one that asked too. */
  const change = <T>(make: () => T): T => {
    const result = make();
    changed();
    return result;
  };
  return {
    scheduler,
    handlers: {
      'schedules.list': () => store.list(),
      'schedules.create': (input) => change(() => store.create(input)),
      'schedules.update': ({ id, ...input }) =>
        change(() => store.update(id, input)),
      'schedules.setPaused': ({ id, paused }) =>
        change(() => store.setPaused(id, paused)),
      'schedules.delete': ({ id }) =>
        change(() => {
          store.delete(id);
          return null;
        }),
    },
    close: () => {
      unsubscribe();
      return scheduler.close();
    },
  };
}
