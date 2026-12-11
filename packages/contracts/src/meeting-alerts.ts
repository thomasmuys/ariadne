import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { CalendarEvent } from './calendars.ts';

/** How long before a meeting its notification comes, in minutes. */
export const MEETING_ALERT_MINUTES = [1, 5, 10, 15] as const;

/** The lead time a new workspace starts with. */
export const DEFAULT_MEETING_ALERT = 5;

/**
 * Minutes before each timed meeting that Ariadne notifies, or null when
 * meeting notifications are off.
 */
export const MeetingAlertSetting = z.union([
  z.null(),
  ...MEETING_ALERT_MINUTES.map((minutes) => z.literal(minutes)),
]);
export type MeetingAlertSetting = z.infer<typeof MeetingAlertSetting>;

export const MeetingAlertMethods = {
  /** How long before each meeting Ariadne notifies, or null for never. */
  'calendars.alertSetting': {
    params: NoParams,
    result: z.object({ minutes: MeetingAlertSetting }),
  },
  /** Changes how long before each meeting Ariadne notifies. */
  'calendars.setAlertSetting': {
    params: z.object({ minutes: MeetingAlertSetting }),
    result: z.object({ minutes: MeetingAlertSetting }),
  },
  /**
   * The meetings whose notification is due now, each handed out once (also
   * across restarts): timed events on shown calendars that start within
   * the lead time or began moments ago, leaving out those the user
   * declined.
   */
  'calendars.takeAlerts': {
    params: NoParams,
    result: z.array(CalendarEvent),
  },
} as const;

/** Events the host pushes about meeting notifications. */
export const MeetingAlertEvents = [
  /** A meeting's notification is due: take it with `calendars.takeAlerts`. */
  z.object({
    type: z.literal('event'),
    event: z.literal('calendars.alertsDue'),
    data: z.object({}),
  }),
  /** The lead time changed, in this window or another. */
  z.object({
    type: z.literal('event'),
    event: z.literal('calendars.alertSettingChanged'),
    data: z.object({ minutes: MeetingAlertSetting }),
  }),
] as const;
