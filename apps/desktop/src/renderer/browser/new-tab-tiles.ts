import type { NewTabSites, TopSite } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button } from '../dom.ts';
import type { NoticeAction } from '../notice.ts';
import {
  section,
  showEmpty,
  siteName,
  siteTile,
  type IconUrls,
  type SiteLink,
} from './new-tab-parts.ts';

export interface TopSiteTilesOptions {
  api: Pick<AriadneBridge, 'call'>;
  icons: IconUrls;
  /** What a tile opens. */
  link(site: TopSite, focusKey: string): SiteLink;
  /** Drops answers on their way: the tiles are about to change. */
  dropLoads(): void;
  /** Asks the host for the page again. */
  reload(): void;
  /** Draws the page again from what it has. */
  redraw(): void;
  /** Where the keyboard goes when the last tile goes. */
  focusAddress(): void;
  onNotice(text: string, action?: NoticeAction): void;
  onError(error: unknown): void;
}

export interface TopSiteTiles {
  element: HTMLElement;
  /** Draws the tiles of the host's latest answer, without those being removed. */
  draw(sites: NewTabSites | undefined): void;
  /** An answer came, asked for after every removal the host took so far. */
  landed(): void;
  /** The host's answer drew: a tile put back by Undo takes the keyboard. */
  loaded(): void;
}

const tileKey = (origin: string) => `site:${origin}`;

/**
 * The Top sites section: a tile per site, which Delete or its × removes at
 * once (Undo in the notice puts it back), Restore for every removed site,
 * and Left, Right, Home and End to move among the tiles.
 */
export function createTopSiteTiles(options: TopSiteTilesOptions): TopSiteTiles {
  const { api, onError } = options;
  const top = section('Top sites', 'new-tab-top');
  top.list.classList.add('new-tab-tiles');
  const restore = button('', () => putBack(undefined, undefined), {
    className: 'quiet small',
    hidden: true,
  });
  top.head.append(restore);
  top.list.addEventListener('keydown', moveAmongTiles);
  /**
   * Sites removed here, kept off until an answer asked for after the host
   * took the removal has drawn.
   */
  const removing = new Set<string>();
  /** Removals the host took; they leave `removing` at the next answer. */
  const taken = new Set<string>();
  /** The tile to focus once the next answer drew it (after Undo). */
  let focusNext: string | undefined;

  const tiles = () => [
    ...top.list.querySelectorAll<HTMLElement>('.new-tab-tile'),
  ];
  const findTile = (key: string) =>
    tiles().find((tile) => tile.dataset.focusKey === key);

  function draw(sites: NewTabSites | undefined): void {
    const shown = (sites?.topSites ?? []).filter(
      (site) => !removing.has(site.origin),
    );
    top.list.replaceChildren(
      ...shown.map((site) =>
        siteTile(
          options.link(site, tileKey(site.origin)),
          site.icon,
          options.icons,
          () => remove(site),
        ),
      ),
    );
    const removed = (sites?.removed ?? 0) + removing.size;
    restore.hidden = removed === 0;
    restore.textContent =
      removed === 1
        ? 'Restore 1 removed site'
        : `Restore ${removed} removed sites`;
    showEmpty(
      top,
      sites && shown.length === 0
        ? 'Sites you visit often show here.'
        : undefined,
    );
  }

  /** Takes a tile off at once, moves the keyboard on, and offers Undo. */
  function remove(site: TopSite): void {
    const next = neighbourOf(tileKey(site.origin));
    const hadKeyboard = findTile(tileKey(site.origin))?.parentElement?.contains(
      document.activeElement,
    );
    removing.add(site.origin);
    options.dropLoads();
    options.redraw();
    if (next) findTile(next)?.focus();
    else if (hadKeyboard) options.focusAddress();
    const name = siteName(site.url);
    api.call('browserHistory.removeTopSite', { url: site.url }).then(
      () => {
        taken.add(site.origin);
        options.reload();
      },
      (error: unknown) => {
        removing.delete(site.origin);
        options.redraw();
        onError(error);
      },
    );
    options.onNotice(`Removed ${name} from top sites`, {
      label: 'Undo',
      name: `Undo removing ${name}`,
      run: () => putBack([site.url], site.origin),
    });
  }

  /** Puts removed sites back: `urls`, or all; `origin`'s tile takes the keyboard. */
  function putBack(urls: string[] | undefined, origin: string | undefined) {
    options.dropLoads();
    api
      .call('browserHistory.restoreTopSites', urls ? { urls } : {})
      .then(() => {
        focusNext = origin && tileKey(origin);
        options.reload();
      }, onError);
  }

  /** The tile after `key`'s, else the one before, if the keyboard is on it. */
  function neighbourOf(key: string): string | undefined {
    const all = tiles();
    const at = all.findIndex((tile) => tile.dataset.focusKey === key);
    const item = all[at]?.parentElement;
    if (!item?.contains(document.activeElement)) return undefined;
    return (all[at + 1] ?? all[at - 1])?.dataset.focusKey;
  }

  function moveAmongTiles(event: KeyboardEvent): void {
    const all = tiles();
    const at = all.findIndex((tile) => tile === document.activeElement);
    if (at === -1) return;
    const moves: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      Home: 0,
      End: all.length - 1,
    };
    const to = moves[event.key];
    const target = to === undefined ? undefined : all[to];
    if (!target) return;
    event.preventDefault();
    target.focus();
  }

  return {
    element: top.element,
    draw,
    landed() {
      for (const origin of taken) removing.delete(origin);
      taken.clear();
    },
    loaded() {
      const key = focusNext;
      focusNext = undefined;
      const tile = key && findTile(key);
      if (tile && document.activeElement === document.body) tile.focus();
    },
  };
}
