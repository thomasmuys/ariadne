import { MAX_SITE_URL } from '@ariadne/contracts';
import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import { webUrl } from '../../browser-tabs/address.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswer, latestAnswerPer } from '../latest-answer.ts';
import { icon } from '../icons.ts';

export interface BookmarkStarOptions {
  /** The star button. */
  element: HTMLButtonElement;
  api: Pick<AriadneBridge, 'call'> & FollowHostApi;
  /** The tab the star is for. */
  active(): BrowserTab | undefined;
  onError(error: unknown): void;
}

export interface BookmarkStar {
  /** Shows whether the active tab's page is bookmarked. */
  render(): void;
  /** Loads the bookmarked addresses again, after this window changed them elsewhere. */
  reload(): void;
}

const LABEL = 'Bookmark this page';

/** The active tab's address, if it is one a bookmark can keep. */
function bookmarkable(tab: BrowserTab | undefined): string | undefined {
  const url = tab && !tab.error ? webUrl(tab.url) : undefined;
  return url && url.length <= MAX_SITE_URL ? url : undefined;
}

/**
 * The star in the address bar: filled when the page is bookmarked, and a
 * press bookmarks it or takes the bookmark off. It knows the bookmarked
 * addresses (from the host, again after another window changes them) and
 * shows a press at once; an answer to an older load can't undo it.
 */
export function createBookmarkStar(options: BookmarkStarOptions): BookmarkStar {
  const { element, api, active, onError } = options;
  element.setAttribute('aria-label', LABEL);
  element.title = LABEL;
  element.replaceChildren(icon('star'));
  let saved = new Set<string>();
  /** Presses on their way to the host, by address: bookmarked or not. */
  const pending = new Map<string, { on: boolean }>();
  /** Only the newest load is shown; a press drops the ones on their way. */
  const loads = latestAnswer();
  /** Only the newest press on each address settles it. */
  const presses = latestAnswerPer<string>();

  const isOn = (url: string) => pending.get(url)?.on ?? saved.has(url);

  function load(): void {
    const asked = loads.ask();
    api.call('bookmarks.list').then((bookmarks) => {
      if (asked.stale()) return;
      saved = new Set(bookmarks.map((bookmark) => bookmark.url));
      render();
    }, onError);
  }

  function render(): void {
    const url = bookmarkable(active());
    element.disabled = !url;
    const on = !!url && isOn(url);
    element.setAttribute('aria-pressed', String(on));
  }

  function toggle(): void {
    const tab = active();
    const url = bookmarkable(tab);
    if (!tab || !url) return;
    const on = !isOn(url);
    const press = presses.ask(url);
    pending.set(url, { on });
    // Any load on its way started before this press.
    loads.drop();
    render();
    const done = on
      ? api.call('bookmarks.add', { url, title: tab.title })
      : api.call('bookmarks.remove', { url });
    done
      .then(
        () => {
          if (on) saved.add(url);
          else saved.delete(url);
        },
        (error: unknown) => {
          onError(error);
          load();
        },
      )
      .finally(() => {
        if (!press.stale()) pending.delete(url);
        render();
      });
  }

  element.addEventListener('click', toggle);
  followHost(api, { load, events: ['bookmarks.changed'], onError });
  return { render, reload: load };
}
