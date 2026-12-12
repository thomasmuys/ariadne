import type { RpcMethodName } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import type { Clients, HostFeature } from '../host-feature.ts';
import type { MailDrafts } from './drafts.ts';
import { MailLaterClock } from './later-clock.ts';
import type { Mail } from './mail.ts';
import type { MailOutbox } from './outbox.ts';
import { MailSchedule } from './scheduled.ts';
import { MailSnoozes } from './snoozes.ts';

type LaterMethod = Extract<
  RpcMethodName,
  | 'mail.snooze'
  | 'mail.unsnooze'
  | 'mail.snoozed'
  | 'mail.scheduled'
  | 'mail.scheduleReply'
  | 'mail.scheduleNew'
  | 'mail.sendScheduled'
  | 'mail.unschedule'
>;

/**
 * Snoozed and scheduled mail: their store, the clock that wakes and sends
 * them, and their methods. Started with Mail, closed before it.
 */
export function mailLater({
  db,
  mail,
  outbox,
  drafts,
  clients,
}: {
  db: WorkspaceDb;
  mail: Mail;
  outbox: MailOutbox;
  drafts: MailDrafts;
  clients: Clients;
}): Pick<HostFeature<LaterMethod>, 'handlers'> & {
  close(): Promise<void>;
  snoozes: MailSnoozes;
  schedule: MailSchedule;
} {
  const snoozes = new MailSnoozes({ db });
  const schedule = new MailSchedule({
    db,
    mail,
    outbox,
    drafts,
    sentLater: (data) =>
      clients.broadcast({ type: 'event', event: 'mail.sentLater', data }),
  });
  const clock = new MailLaterClock({
    snoozes,
    schedule,
    syncedAt: () => mail.syncedAt(),
    changed: () => mail.notify(),
  });
  clock.every();
  return {
    snoozes,
    schedule,
    handlers: {
      'mail.snooze': ({ id, until }) => {
        const snoozed = snoozes.snooze(id, until);
        mail.notify();
        return snoozed;
      },
      'mail.unsnooze': ({ id }) => {
        snoozes.unsnooze(id);
        mail.notify();
        return null;
      },
      'mail.snoozed': () => mail.snoozed(),
      'mail.scheduled': () => schedule.list(),
      'mail.scheduleReply': (asked) => schedule.scheduleReply(asked),
      'mail.scheduleNew': (asked) => schedule.scheduleNew(asked),
      'mail.sendScheduled': ({ id }) => schedule.sendNow(id),
      'mail.unschedule': ({ id }) => schedule.unschedule(id),
    },
    close: async () => {
      clock.close();
      await schedule.close();
    },
  };
}
