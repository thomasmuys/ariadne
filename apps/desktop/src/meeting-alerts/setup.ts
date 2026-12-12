import { callServiceOf } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import type { Notifier } from '../notices/shown.ts';
import { takeWhenDue } from '../notices/take-due.ts';
import { OPEN_EVENT_CHANNEL } from './channels.ts';
import { meetingNotice } from './notice.ts';

export interface MeetingAlertsSetup {
  client: Pick<HostClient, 'call' | 'onEvent' | 'onState'>;
  notifier: Notifier;
  /** Opens a call link in the default browser, which hands it to its app. */
  openCall: (url: string) => void;
  now?: () => Date;
}

/**
 * A desktop notification before each meeting, under the same switch as
 * agent runs and task reminders. The host says when one is due and hands
 * each out once. **Join** opens the call where the system shows buttons; a
 * click shows the meeting's details, where Join is the first button.
 */
export function setUpMeetingAlerts({
  client,
  notifier,
  openCall,
  now = () => new Date(),
}: MeetingAlertsSetup): void {
  takeWhenDue({
    client,
    name: 'meeting alerts',
    dueEvent: 'calendars.alertsDue',
    take: () => client.call('calendars.takeAlerts', undefined),
    show: (event) => {
      const { callUrl } = event;
      notifier.notify(
        `meeting:${event.calendarId}/${event.id}`,
        // Held by a pause past its start, it no longer helps.
        { ...meetingNotice(event, now()), staleAt: event.start },
        {
          channel: OPEN_EVENT_CHANNEL,
          id: JSON.stringify({
            calendarId: event.calendarId,
            id: event.id,
            start: event.start,
          }),
        },
        callUrl && callServiceOf(callUrl)
          ? { text: 'Join', run: () => openCall(callUrl) }
          : undefined,
      );
    },
  });
}
