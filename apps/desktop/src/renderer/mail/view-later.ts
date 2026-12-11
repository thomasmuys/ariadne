import type {
  HostEvent,
  MailConversationSummary,
  MailScheduled,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import type { LatestAnswer } from '../latest-answer.ts';
import type { LaterCounts, MailList } from './folder-list.ts';
import type { MessageActsOptions } from './message-moves.ts';
import type { ScheduledActions } from './scheduled-list.ts';
import { subjectLine } from './sender.ts';
import { createSnoozeActs, type SnoozeActions } from './snooze-acts.ts';

type SentLater = Extract<HostEvent, { event: 'mail.sentLater' }>['data'];

/** The parts of the Mail view's state that mail for later changes. */
export interface LaterState {
  /** The list the column shows. */
  folder: MailList;
  /** The snoozed conversations, the first back first. */
  snoozed: MailConversationSummary[];
  /** The scheduled mail, the first to go first. */
  scheduled: MailScheduled[];
}

/** How many are snoozed and scheduled, for the folder list's rows. */
export const laterCounts = (state: LaterState): LaterCounts => ({
  snoozed: state.snoozed.length,
  scheduled: state.scheduled.length,
});

/** What the Mail view says when scheduled mail went out or failed by itself. */
export function sentLaterText(sent: SentLater): string {
  const what = `“${subjectLine(sent.subject)}”`;
  if (sent.error !== undefined)
    return `Scheduled mail ${what} was not sent: ${sent.error}`;
  return sent.late
    ? `Scheduled mail ${what} went out late to ${sent.to}: Ariadne was closed at its time.`
    : `Scheduled mail ${what} went out to ${sent.to}.`;
}

/**
 * Snoozed and Scheduled in the Mail view: loading both (for their counts
 * and lists), the Scheduled list's Send now, Edit and Cancel, and saying
 * when scheduled mail went out by itself. Edit and Cancel take a mail off
 * the schedule as a draft: a reply on its message, a new mail in Drafts.
 */
export function laterLoads({
  acts,
  answers,
  openConversation,
  openDraft,
}: {
  /** What the view's other acts are built from; snoozing shares it. */
  acts: MessageActsOptions & {
    api: Pick<AriadneBridge, 'onHostEvent'>;
    state: MessageActsOptions['state'] & LaterState;
  };
  answers: { later: LatestAnswer };
  /** Shows conversation `id` in the inbox, with its reply draft. */
  openConversation(id: number): void;
  /** Opens new-mail draft `id` in the new mail box. */
  openDraft(id: string): Promise<void>;
}) {
  const { api, state, render, layout, onError } = acts;
  const snoozing = createSnoozeActs({
    ...acts,
    inSnoozed: () => state.folder === 'snoozed',
  });

  async function loadLater(): Promise<void> {
    const asked = answers.later.ask();
    const [snoozed, scheduled] = await Promise.all([
      api.call('mail.snoozed'),
      api.call('mail.scheduled'),
    ]);
    if (asked.stale()) return;
    state.snoozed = snoozed;
    state.scheduled = scheduled;
    // The Snoozed list shows the same rows as its count.
    if (state.folder === 'snoozed') return;
    render();
  }

  const say = (words: string) => (layout().note.textContent = words);
  // Scheduled mail went out or failed by itself: say so.
  api.onHostEvent((event) => {
    if (event.event === 'mail.sentLater' && state.visible)
      say(sentLaterText(event.data));
  });
  const reload = () => void loadLater().catch(onError);

  /** Takes `mail` off the schedule; says where it went back to. */
  async function unschedule(mail: MailScheduled, edit: boolean) {
    answers.later.drop();
    state.scheduled = state.scheduled.filter((each) => each.id !== mail.id);
    render();
    try {
      const back = await api.call('mail.unschedule', { id: mail.id });
      if (edit) {
        if (back.kind === 'reply') openConversation(back.id);
        else await openDraft(back.id);
      } else
        layout().undo.show(
          back.kind === 'reply'
            ? `“${subjectLine(mail.subject)}” is a draft reply on its message again.`
            : `“${subjectLine(mail.subject)}” is in Drafts again.`,
        );
    } catch (error) {
      onError(error);
    }
    reload();
  }

  const actions: ScheduledActions & SnoozeActions = {
    ...snoozing,
    sendScheduled(mail) {
      say(`Sending “${subjectLine(mail.subject)}”…`);
      api.call('mail.sendScheduled', { id: mail.id }).then(
        () => say(`Sent “${subjectLine(mail.subject)}”.`),
        (error: unknown) => say(errorText(error)),
      );
      reload();
    },
    editScheduled: (mail) => void unschedule(mail, true),
    cancelScheduled: (mail) => void unschedule(mail, false),
  };

  return {
    loadLater,
    actions,
    /** What the view offers the window's commands. */
    methods: {
      isSnoozed: () => state.snoozed.some((c) => c.id === state.openId),
      unsnooze() {
        if (state.openId !== undefined) snoozing.unsnooze(state.openId);
      },
    },
  };
}
