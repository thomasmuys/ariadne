import type { AgentRun } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import type { PauseState } from '../notices/pause-rules.ts';
import type { UpdateState } from '../update-state.ts';
import type { TrayInputs, TrayUpdate, WaitingRun } from './tray-status.ts';

/** Reminders change in bursts (an agent ordering tasks): ask once after. */
const REMINDER_DELAY_MS = 1000;

interface KnownRun {
  title: string;
  status: AgentRun['status'];
  updatedAt: string;
}

export interface TrayFeedOptions {
  client: Pick<HostClient, 'call' | 'onEvent' | 'onState' | 'state'>;
  /** The update flow's state, once it has one, and its changes. */
  updates: {
    state(): UpdateState | undefined;
    onState(listener: () => void): void;
  };
  pause: {
    readonly state: PauseState;
    onChange(listener: () => void): void;
  };
  /** Something the tray shows may have changed. */
  onChange: (inputs: TrayInputs) => void;
  now?: () => Date;
}

/**
 * Follows what the tray shows (#1043) from what the app already hears: the
 * host's state, run changes, task changes for the next reminder, the update
 * flow and the notification pause. Runs are listed again at each connect,
 * so a run that changed while the host was away is right again.
 */
export function trayFeed(options: TrayFeedOptions): {
  inputs(): TrayInputs;
  close(): void;
} {
  const { client, now = () => new Date() } = options;
  const runs = new Map<string, KnownRun>();
  let nextReminder: string | null = null;
  /** Only the answer to the latest question of each kind counts. */
  let reminderAsk = 0;
  let runsAsk = 0;
  let reminderTimer: ReturnType<typeof setTimeout> | undefined;
  let dayTimer: ReturnType<typeof setTimeout> | undefined;

  const inputs = (): TrayInputs => {
    const all = [...runs.entries()];
    const waiting: WaitingRun[] = all
      .filter(([, run]) => run.status === 'waiting')
      .sort(([, a], [, b]) => b.updatedAt.localeCompare(a.updatedAt))
      .map(([id, run]) => ({ id, title: run.title }));
    return {
      host:
        client.state.status === 'connected'
          ? 'connected'
          : client.state.status === 'connecting'
            ? 'starting'
            : 'restarting',
      waiting,
      working: all.filter(([, run]) => run.status === 'running').length,
      nextReminder,
      update: trayUpdate(options.updates.state()),
      pause: options.pause.state,
      now: now(),
    };
  };
  const changed = () => options.onChange(inputs());

  const learn = (run: AgentRun) => {
    const known = runs.get(run.id);
    // A pushed change may have overtaken the list on its way.
    if (known && known.updatedAt > run.updatedAt) return;
    runs.set(run.id, {
      title: run.title,
      status: run.status,
      updatedAt: run.updatedAt,
    });
  };

  const askReminder = () => {
    clearTimeout(reminderTimer);
    reminderTimer = undefined;
    if (client.state.status !== 'connected') return;
    const asked = ++reminderAsk;
    client.call('tasks.nextReminder', undefined).then(
      (next) => {
        if (asked !== reminderAsk) return;
        nextReminder = next;
        changed();
      },
      (error: unknown) =>
        console.warn('[tray] could not ask for the next reminder', error),
    );
  };
  const askReminderSoon = () => {
    reminderTimer ??= setTimeout(askReminder, REMINDER_DELAY_MS);
  };

  /** Lists the runs anew and asks for the next reminder. */
  const connected = () => {
    const asked = ++runsAsk;
    const askedAt = now().toISOString();
    client.call('runs.list', {}).then(
      (list) => {
        if (asked !== runsAsk) return;
        const listed = new Set(list.map((run) => run.id));
        // A run heard of since asking may be newer than the list.
        for (const [id, run] of runs)
          if (!listed.has(id) && run.updatedAt < askedAt) runs.delete(id);
        for (const run of list) learn(run);
        changed();
      },
      (error: unknown) => console.warn('[tray] runs.list failed', error),
    );
    askReminder();
  };
  client.onState((state) => {
    if (state.status === 'connected') connected();
    changed();
  });
  if (client.state.status === 'connected') connected();
  client.onEvent((event) => {
    if (event.event === 'runs.changed') {
      learn(event.data.run);
      changed();
    } else if (
      event.event === 'tasks.changed' ||
      event.event === 'tasks.remindersDue'
    ) {
      askReminderSoon();
    }
  });
  options.updates.onState(changed);
  options.pause.onChange(changed);

  // "tomorrow 09:00" becomes "09:00" at midnight, and the pause's "Until
  // 08:00" becomes "Until tomorrow 08:00" at 08:00.
  const atTurn = () => {
    const at = now();
    const turn = new Date(at);
    turn.setHours(at.getHours() < 8 ? 8 : 24, 0, 0, 0);
    dayTimer = setTimeout(
      () => {
        changed();
        atTurn();
      },
      turn.getTime() - at.getTime() + 1000,
    );
    dayTimer.unref();
  };
  atTurn();

  return {
    inputs,
    close() {
      clearTimeout(reminderTimer);
      clearTimeout(dayTimer);
    },
  };
}

/** The update the tray offers or follows; none while idle, checking or failed. */
function trayUpdate(state: UpdateState | undefined): TrayUpdate | null {
  if (!state) return null;
  switch (state.status) {
    case 'available':
    case 'ready':
    case 'downloading':
    case 'installing':
      return { status: state.status, version: state.version };
    default:
      return null;
  }
}
