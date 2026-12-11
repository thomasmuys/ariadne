import type { Calendar, CalendarEvent, HostEvent } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswer, type Asked } from '../latest-answer.ts';

export type CalendarApi = Pick<AriadneBridge, 'call' | 'onHostEvent'>;

/** The calendars the user subscribes to and their events for the days shown. */
export interface CalendarSource {
  /** Every calendar, with changes still on their way to the host. */
  readonly calendars: readonly Calendar[];
  /** The events loaded for the days asked for last. */
  readonly events: readonly CalendarEvent[];
  /**
   * The calendars arrived, and the events of the days asked for last too
   * when there are any calendars: a view can say there are none.
   */
  readonly ready: boolean;
  /** The last load failed; `want` or `retry` tries again. */
  readonly failed: boolean;
  /** Loads the calendars and their events again, after a failure. */
  retry(): void;
  /**
   * Loads the calendars the first time, and the events of `from` to `to`
   * unless they are loaded or loading.
   */
  want(from: string, to: string): void;
  /** Loads the calendars and follows their changes, without any events. */
  watch(): void;
  /**
   * The calendar is not shown: changes from the host wait for the next
   * `want` instead of redrawing the view.
   */
  pause(): void;
  /** Shows or hides a calendar's events; the view shows it at once. */
  setShown(id: string, shown: boolean): void;
  /** Takes a calendar the host returned after a change. */
  merge(calendar: Calendar): void;
  /** Takes the list the host returned, dropping removed calendars. */
  replace(calendars: readonly Calendar[]): void;
}

/**
 * Loads calendars and their events, again when the host says they changed,
 * and calls `changed` after each answer. Lists and events each have their
 * own `latestAnswer`, dropped by every write, so an older answer never lands
 * last.
 */
export function createCalendarSource({
  api,
  onError,
  changed,
}: {
  api: CalendarApi;
  onError: (error: unknown) => void;
  changed: () => void;
}): CalendarSource {
  let calendars: Calendar[] = [];
  let events: CalendarEvent[] = [];
  const lists = latestAnswer();
  const eventLists = latestAnswer();
  /** The days asked for, `from/to`; loaded or loading. */
  let range: { from: string; to: string } | undefined;
  /** The days whose events arrived last, `from/to`; '' once only a list did. */
  let loaded: string | undefined;
  const asked = () => range && `${range.from}/${range.to}`;
  /** Show or hide changes sent and not answered, by calendar. */
  const pending = new Map<string, { shown: boolean; count: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listed = false;
  let failed = false;

  function fail(error: unknown): void {
    failed = true;
    onError(error);
    changed();
  }
  /** The calendar is shown and wants changes as they come. */
  let active = false;
  /** The host changed calendars while paused. */
  let stale = false;
  /** The last list asked for. */
  let requested: Asked | undefined;

  function loadList(): void {
    listed = true;
    const request = lists.ask();
    requested = request;
    api.call('calendars.list').then((list) => {
      if (request.stale()) {
        // A change of ours came after it was asked for, and no newer list
        // is on its way: ask again rather than miss what it carried.
        if (request === requested) loadList();
        return;
      }
      calendars = list;
      failed = false;
      loaded ??= '';
      // Their events changed too, or were waiting for the list.
      loadEvents();
      changed();
    }, fail);
  }

  /** Loads the events of the days asked for, when there are calendars. */
  function loadEvents(): void {
    if (!range || calendars.length === 0) return;
    const request = eventLists.ask();
    const days = asked();
    api.call('calendars.events', range).then((list) => {
      if (request.stale()) return;
      events = list;
      loaded = days;
      changed();
    }, fail);
  }

  api.onHostEvent((event: HostEvent) => {
    if (event.event !== 'calendars.changed' || !listed) return;
    if (!active) {
      stale = true;
      return;
    }
    // A fetch of several calendars changes them in a burst.
    clearTimeout(timer);
    timer = setTimeout(loadList, 100);
  });

  function merge(calendar: Calendar): void {
    lists.drop();
    calendars = calendars.some((c) => c.id === calendar.id)
      ? calendars.map((c) => (c.id === calendar.id ? calendar : c))
      : [...calendars, calendar];
    changed();
  }

  function watch(): void {
    active = true;
    if (!listed || stale) {
      stale = false;
      loadList();
    }
  }

  return {
    watch,
    get calendars() {
      return withPending(calendars, pending);
    },
    get events() {
      return events;
    },
    get failed() {
      return failed;
    },
    retry: () => loadList(),
    get ready() {
      return loaded !== undefined && (!calendars.length || loaded === asked());
    },
    want(from, to) {
      watch();
      if (range?.from === from && range.to === to) return;
      range = { from, to };
      loadEvents();
    },
    pause() {
      active = false;
      clearTimeout(timer);
      // A change the timer held back is loaded on the next `want`.
      if (listed) stale = true;
    },
    setShown(id, shown) {
      lists.drop();
      sendShown(
        { api, pending, id, shown },
        { merge, loadList, changed, onError },
      );
    },
    merge,
    replace(list) {
      lists.drop();
      calendars = [...list];
      changed();
    },
  };
}

/** Sends a calendar's show or hide; only the last answer is kept. */
function sendShown(
  {
    api,
    pending,
    id,
    shown,
  }: {
    api: CalendarApi;
    pending: Map<string, { shown: boolean; count: number }>;
    id: string;
    shown: boolean;
  },
  then: {
    merge(calendar: Calendar): void;
    loadList(): void;
    changed(): void;
    onError(error: unknown): void;
  },
): void {
  pending.set(id, { shown, count: (pending.get(id)?.count ?? 0) + 1 });
  then.changed();
  api
    .call('calendars.update', { id, shown })
    .then(
      (calendar) => {
        // Only the last answer is the state the user chose.
        if (pending.get(id)?.count === 1) then.merge(calendar);
      },
      (error: unknown) => {
        then.onError(error);
        then.loadList();
      },
    )
    .finally(() => {
      if (settle(pending, id)) then.changed();
    });
}

/** The calendars with the show or hide changes still on their way. */
function withPending(
  calendars: readonly Calendar[],
  pending: Map<string, { shown: boolean }>,
): Calendar[] {
  return calendars.map((c) => {
    const sent = pending.get(c.id);
    return sent ? { ...c, shown: sent.shown } : c;
  });
}

/** An answer about calendar `id` is in: forget its change after the last one. */
function settle(
  pending: Map<string, { shown: boolean; count: number }>,
  id: string,
): boolean {
  const now = pending.get(id);
  if (!now) return false;
  if (now.count > 1) now.count -= 1;
  else pending.delete(id);
  return true;
}
