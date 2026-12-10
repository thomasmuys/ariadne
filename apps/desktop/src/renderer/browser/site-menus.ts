import type { HistoryRange } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { armOnce } from '../armed-button.ts';
import { button } from '../dom.ts';
import { createSiteMenu, type SiteMenu } from './site-menu.ts';

/** When a visit was, as a History row says it: the time, with the day unless today. */
export function visitTime(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const day = (date: Date) => date.toDateString();
  if (day(at) === day(now)) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(at) === day(yesterday)) return `Yesterday ${time}`;
  const date = at.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${date} ${time}`;
}

interface MenuOptions {
  toggle: HTMLButtonElement;
  panel: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** Opens a site in the active tab, or a new one. */
  open(url: string): void;
  onError(error: unknown): void;
}

const CLEARS: [HistoryRange, string][] = [
  ['hour', 'Last hour'],
  ['day', 'Last day'],
  ['all', 'All'],
];

/**
 * The History list: the pages one profile's tabs visited, newest first, to
 * search, open and clear.
 */
export function createHistoryMenu(
  options: MenuOptions & {
    /** The profile whose history shows: the active tab's. */
    profile(): { id: string; name: string | undefined };
    /** Says what was cleared, in the window's notice bar. */
    onNotice(text: string): void;
  },
): SiteMenu {
  const { api, profile } = options;
  const menu = createSiteMenu({
    ...options,
    label: 'History',
    placeholder: 'Search history',
    empty: (query) =>
      query ? 'No visited page matches.' : 'Pages you visit show here.',
    load: async (query) => {
      const { id, name } = profile();
      menu.setHeading(name ? `History · ${name}` : 'History');
      const visits = await api.call('browserHistory.list', {
        profile: id,
        query,
      });
      const now = new Date();
      return visits.map((visit) => ({
        url: visit.url,
        title: visit.title,
        note: visitTime(visit.visitedAt, now),
      }));
    },
  });
  for (const [range, text] of CLEARS) {
    const clear = button(text, () => undefined, { className: 'quiet small' });
    const what =
      range === 'all' ? 'all history' : `history of the ${text.toLowerCase()}`;
    clear.setAttribute('aria-label', `Clear ${what}`);
    armOnce(clear, {
      armedText: `Clear ${text.toLowerCase()}?`,
      armedLabel: `Confirm clearing ${what}`,
      onConfirm: () => {
        api
          .call('browserHistory.clear', { profile: profile().id, range })
          .then(({ removed }) => {
            options.onNotice(
              removed === 1 ? 'Cleared 1 visit' : `Cleared ${removed} visits`,
            );
            menu.refresh();
          }, options.onError);
      },
    });
    menu.foot.append(clear);
  }
  menu.foot.prepend(
    Object.assign(document.createElement('span'), {
      className: 'browser-site-hint',
      textContent: 'Clear',
    }),
  );
  return menu;
}

/** The Bookmarks list: every bookmarked site, newest first, to search, open and remove. */
export function createBookmarksMenu(
  options: MenuOptions & {
    /** Called after a bookmark was removed here. */
    onChange(): void;
  },
): SiteMenu {
  const { api } = options;
  return createSiteMenu({
    ...options,
    label: 'Bookmarks',
    placeholder: 'Search bookmarks',
    empty: (query) =>
      query
        ? 'No bookmark matches.'
        : 'Bookmark a page with the star in the address bar.',
    load: (query) => api.call('bookmarks.list', { query }),
    remove: {
      text: 'Remove',
      run: async ({ url }) => {
        await api.call('bookmarks.remove', { url });
        options.onChange();
      },
    },
  });
}
