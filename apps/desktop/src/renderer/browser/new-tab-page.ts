import { NEW_TAB_CLOSED, type NewTabSites } from '@ariadne/contracts';
import type {
  BrowserTab,
  ClosedTabEntry,
} from '../../browser-tabs/browser-state.ts';
import { originOf } from '../../browser-tabs/site-permissions.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { NoticeAction } from '../notice.ts';
import {
  IconUrls,
  section,
  showEmpty,
  siteRow,
  type SiteLink,
} from './new-tab-parts.ts';
import { createTopSiteTiles } from './new-tab-tiles.ts';

export interface NewTabPageOptions {
  /** The page area, which the new tab page fills while a new tab shows. */
  page: HTMLElement;
  api: Pick<AriadneBridge, 'call'> & FollowHostApi;
  /** Opens a site in the new tab, or in another new tab (`newTab`). */
  open(url: string, newTab: boolean): void;
  /** Opens closed tab `id` again in place of the new tab. */
  reopen(id: string): void;
  /** Opens the Bookmarks list in the address bar. */
  openBookmarks(): void;
  /** Where the keyboard goes when nothing on the page is left to take it. */
  focusAddress(): void;
  onNotice(text: string, action?: NoticeAction): void;
  onError(error: unknown): void;
}

export interface NewTabPage {
  /**
   * Shows the page while `tab` is a new tab that shows nothing yet and the
   * browser is `visible`, with the window's `closed` tabs.
   */
  render(
    tab: BrowserTab | undefined,
    closed: readonly ClosedTabEntry[],
    visible: boolean,
  ): void;
  /** Loads again, if it shows: this window changed bookmarks elsewhere. */
  reload(): void;
}

/** Whether a tab shows the new tab page: nothing loaded, and nothing went wrong. */
const showsNewTabPage = (tab: BrowserTab | undefined) =>
  !!tab && !tab.url && !tab.error && !tab.certificate;

type Link = (site: { url: string; title: string }, key: string) => SiteLink;
type ClosedRow = ClosedTabEntry & { origin: string | undefined };

/**
 * What a new tab shows: the sites its profile visits most as tiles
 * (`new-tab-tiles.ts`), the newest bookmarks and the tabs closed lately.
 * It shows what it last had for the profile at once, then the host's
 * answer; it never redraws under the pointer, and keeps the keyboard on
 * the same site when it does.
 */
export function createNewTabPage(options: NewTabPageOptions): NewTabPage {
  const { api, onError } = options;
  const icons = new IconUrls();
  const loads = latestAnswer(() => !root.hidden);
  /** What the host last said, per profile, to show at once next time. */
  const known = new Map<string, NewTabSites>();
  let shown: { tab: string; profile: string } | undefined;
  let closed: ClosedRow[] = [];
  const tiles = createTopSiteTiles({
    api,
    icons,
    link,
    dropLoads: () => loads.drop(),
    reload: load,
    redraw: draw,
    focusAddress: options.focusAddress,
    onNotice: options.onNotice,
    onError,
  });
  const parts = createParts(options, load);
  const root = el(
    'div',
    { className: 'new-tab', hidden: true },
    parts.problemBox,
    tiles.element,
    el('div', { className: 'new-tab-columns' }, parts.marks, parts.closed),
  );
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'New tab');
  options.page.append(root);
  const holdDraws = whilePointerDown(root, draw);

  function load(): void {
    if (!shown) return;
    const { profile } = shown;
    const asked = loads.ask();
    root.setAttribute('aria-busy', 'true');
    const closedOrigins = closed
      .map((tab) => tab.origin)
      .filter((origin) => origin !== undefined);
    api.call('browserHistory.newTab', { profile, closedOrigins }).then(
      (sites) => {
        if (asked.stale()) return;
        known.set(profile, sites);
        tiles.landed();
        parts.showProblem(undefined);
        draw();
        tiles.loaded();
      },
      (error: unknown) => {
        if (asked.stale()) return;
        parts.showProblem(error);
        draw();
      },
    );
  }

  function draw(): void {
    root.removeAttribute('aria-busy');
    if (holdDraws()) return;
    keepingFocus(root, () => {
      icons.free();
      const sites = shown && known.get(shown.profile);
      tiles.draw(sites);
      parts.drawBookmarks(sites, link, icons);
      parts.drawClosed(closed, sites?.closedIcons, icons);
    });
  }

  /** What a tile or row opens: Ctrl, Cmd or a middle click opens a new tab. */
  function link(site: { url: string; title: string }, focusKey: string) {
    return {
      url: site.url,
      title: site.title,
      focusKey,
      open: (event: MouseEvent) =>
        options.open(
          site.url,
          event.button === 1 || event.ctrlKey || event.metaKey,
        ),
    };
  }

  followHost(api, {
    load,
    events: ['topSites.changed', 'bookmarks.changed'],
    onError,
  });

  return {
    reload: load,
    render(tab, nextClosed, visible) {
      const showing = visible && showsNewTabPage(tab) ? tab : undefined;
      root.hidden = !showing;
      if (!showing) {
        shown = undefined;
        loads.drop();
        return;
      }
      const recent = nextClosed.slice(0, NEW_TAB_CLOSED);
      if (
        shown?.tab === showing.id &&
        shown.profile === showing.profile &&
        sameClosed(closed, recent)
      ) {
        return;
      }
      closed = recent.map((tab) => ({ ...tab, origin: originOf(tab.url) }));
      shown = { tab: showing.id, profile: showing.profile };
      // What the profile had last time shows at once; the answer follows.
      draw();
      load();
    },
  };
}

/** The Bookmarks and Recently closed sections, and what went wrong loading. */
function createParts(options: NewTabPageOptions, retry: () => void) {
  const marks = section('Bookmarks', 'new-tab-bookmarks');
  marks.head.append(
    button('All bookmarks', () => options.openBookmarks(), {
      className: 'quiet small',
    }),
  );
  const closed = section('Recently closed', 'new-tab-closed');
  const problem = el('p', { className: 'new-tab-problem' });
  const problemBox = el(
    'div',
    { className: 'new-tab-problem-box', hidden: true },
    problem,
    button('Try again', retry, { className: 'small' }),
  );
  return {
    marks: marks.element,
    closed: closed.element,
    problemBox,
    showProblem(error: unknown): void {
      problemBox.hidden = error === undefined;
      problem.textContent =
        error === undefined
          ? ''
          : `Top sites and bookmarks didn’t load: ${errorText(error)} They show again once Ariadne’s background service answers.`;
    },
    drawBookmarks(sites: NewTabSites | undefined, link: Link, icons: IconUrls) {
      const bookmarks = sites?.bookmarks ?? [];
      marks.list.replaceChildren(
        ...bookmarks.map((bookmark) =>
          siteRow(
            link(bookmark, `bookmark:${bookmark.id}`),
            bookmark.icon,
            icons,
          ),
        ),
      );
      showEmpty(
        marks,
        sites && bookmarks.length === 0
          ? 'Bookmark a page with the star in the address bar.'
          : undefined,
      );
    },
    drawClosed(
      tabs: readonly ClosedRow[],
      closedIcons: NewTabSites['closedIcons'],
      icons: IconUrls,
    ): void {
      closed.list.replaceChildren(
        ...tabs.map((tab) =>
          siteRow(
            {
              url: tab.url,
              title: tab.title,
              focusKey: `closed:${tab.id}`,
              open: () => options.reopen(tab.id),
            },
            tab.origin ? closedIcons?.[tab.origin] : undefined,
            icons,
          ),
        ),
      );
      showEmpty(
        closed,
        tabs.length === 0
          ? 'Tabs you close show here, to open again.'
          : undefined,
      );
    },
  };
}

/**
 * Holds draws while a pointer button is down in `root`, so a click is not
 * lost to a redraw, and draws once it is up. Returns whether to hold now.
 */
function whilePointerDown(root: HTMLElement, draw: () => void): () => boolean {
  let down = false;
  let held = false;
  root.addEventListener('pointerdown', () => (down = true));
  const up = () => {
    down = false;
    if (!held) return;
    held = false;
    draw();
  };
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  return () => {
    if (down) held = true;
    return down;
  };
}

const sameClosed = (
  a: readonly ClosedTabEntry[],
  b: readonly ClosedTabEntry[],
) => a.length === b.length && a.every((tab, i) => tab.id === b[i]?.id);
