import type { MeetingAlertSetting, RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { DueClock } from '../due-clock.ts';
import { WebFetcher } from '../web-fetch.ts';
import { MeetingAlerts } from './alerts.ts';
import { shiftDay } from './ics.ts';
import type { CalendarTools } from './mcp.ts';
import { MeetingNotes } from './meeting-notes.ts';
import { CalendarStore } from './store.ts';
import { CalendarSync } from './sync.ts';

/** How soon after start the host fetches the calendars. */
const FIRST_FETCH_MS = 15_000;
/** How often it fetches them again. */
const FETCH_EVERY_MS = 30 * 60_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; AriadneCalendar/1.0)';

export interface CalendarFeatureOptions {
  /** The fetcher for calendar links; tests reach a server of their own. */
  web?: Pick<WebFetcher, 'get'>;
  now?: () => Date;
  /** False in tests, which fetch and check for due notifications themselves. */
  timers?: boolean;
}

/**
 * Calendars the user subscribes to by their ICS link: fetched now and then,
 * kept for offline use, shown read-only in the calendar view, and given
 * meeting notes.
 */
export function calendarFeature(
  { db, clients, workspace }: Pick<HostContext, 'db' | 'clients' | 'workspace'>,
  {
    web = new WebFetcher({ userAgent: USER_AGENT }),
    now = () => new Date(),
    timers = true,
  }: CalendarFeatureOptions = {},
): HostFeature<Extract<RpcMethodName, `calendars.${string}`>> & {
  agentTools: { calendars: CalendarTools };
  alerts: DueClock;
} {
  const store = new CalendarStore(db);
  const changed = () =>
    clients.broadcast({ type: 'event', event: 'calendars.changed', data: {} });
  const notes = new MeetingNotes({ db, store, ...workspace });
  const sync = new CalendarSync({ store, web, onChange: changed });
  const stop = timers
    ? sync.every({ firstMs: FIRST_FETCH_MS, everyMs: FETCH_EVERY_MS })
    : () => undefined;
  const alerts = new MeetingAlerts(db, store);
  const alertClock = new DueClock({
    name: 'meeting alerts',
    isDue: () => alerts.hasDue(now()),
    due: () =>
      clients.broadcast({
        type: 'event',
        event: 'calendars.alertsDue',
        data: {},
      }),
  });
  if (timers) alertClock.every();
  const alertSetting = () => ({ minutes: alerts.minutes() });
  const setAlertSetting = ({ minutes }: { minutes: MeetingAlertSetting }) => {
    alerts.setMinutes(minutes);
    const setting = alertSetting();
    // Every window's Settings, including changes made by an agent.
    clients.broadcast({
      type: 'event',
      event: 'calendars.alertSettingChanged',
      data: setting,
    });
    alertClock.check();
    return setting;
  };
  return {
    handlers: {
      'calendars.list': () => store.list(),
      'calendars.add': async ({ url }) => {
        const { id } = store.add(url);
        changed();
        await sync.sync(id);
        return store.get(id);
      },
      'calendars.update': async ({ id, ...change }) => {
        const calendar = store.update(id, change);
        changed();
        if (change.url === undefined) return calendar;
        await sync.syncNewLink(id);
        return store.get(id);
      },
      'calendars.remove': ({ id }) => {
        store.remove(id);
        changed();
        return null;
      },
      'calendars.refresh': async (params) => {
        if (!params) return sync.syncAll();
        await sync.sync(params.id);
        return store.list();
      },
      // A day more on each side: the client's zone may be up to 14 hours
      // off UTC, and it places the events on its own days.
      'calendars.events': ({ from, to }) =>
        store.events(shiftDay(from, -1), shiftDay(to, 2)),
      'calendars.event': ({ calendarId, eventId }) =>
        store.details(calendarId, eventId) ?? null,
      'calendars.meetingNote': ({ calendarId, eventId, timeZone }) => {
        const opened = notes.open(calendarId, eventId, timeZone);
        // Windows showing the event offer the note it now has.
        if (opened.created) changed();
        return opened;
      },
      'calendars.alertSetting': alertSetting,
      'calendars.setAlertSetting': setAlertSetting,
      'calendars.takeAlerts': () => alerts.take(now()),
    },
    agentTools: { calendars: { store, alertSetting, setAlertSetting } },
    alerts: alertClock,
    async close() {
      alertClock.close();
      stop();
      await sync.close();
    },
  };
}
