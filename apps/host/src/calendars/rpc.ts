import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { WebFetcher } from '../web-fetch.ts';
import { CalendarStore } from './store.ts';
import { CalendarSync } from './sync.ts';

/** How soon after start the host fetches the calendars. */
const FIRST_FETCH_MS = 15_000;
/** How often it fetches them again. */
const FETCH_EVERY_MS = 30 * 60_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; AriadneCalendar/1.0)';
const DAY_MS = 86_400_000;

/** A day moved by `days`. */
const shift = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

export interface CalendarFeatureOptions {
  /** The fetcher for calendar links; tests reach a server of their own. */
  web?: Pick<WebFetcher, 'get'>;
}

/**
 * Calendars the user subscribes to by their ICS link: fetched now and then,
 * kept for offline use, and shown read-only in the calendar view.
 */
export function calendarFeature(
  { db, clients }: Pick<HostContext, 'db' | 'clients'>,
  {
    web = new WebFetcher({ userAgent: USER_AGENT }),
  }: CalendarFeatureOptions = {},
): HostFeature<Extract<RpcMethodName, `calendars.${string}`>> {
  const store = new CalendarStore(db);
  const changed = () =>
    clients.broadcast({ type: 'event', event: 'calendars.changed', data: {} });
  const sync = new CalendarSync({ store, web, onChange: changed });
  const stop = sync.every({ firstMs: FIRST_FETCH_MS, everyMs: FETCH_EVERY_MS });
  return {
    handlers: {
      'calendars.list': () => store.list(),
      'calendars.add': async ({ url }) => {
        const { id } = store.add(url);
        changed();
        await sync.sync(id);
        return store.get(id);
      },
      'calendars.update': ({ id, ...change }) => {
        const calendar = store.update(id, change);
        changed();
        return calendar;
      },
      'calendars.remove': ({ id }) => {
        store.remove(id);
        changed();
        return null;
      },
      'calendars.refresh': () => sync.syncAll(),
      // A day more on each side: the client's zone may be up to 14 hours
      // off UTC, and it places the events on its own days.
      'calendars.events': ({ from, to }) =>
        store.events(shift(from, -1), shift(to, 2)),
    },
    async close() {
      stop();
      await sync.close();
    },
  };
}
