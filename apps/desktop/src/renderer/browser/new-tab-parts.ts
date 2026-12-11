import type { SiteIcon } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { colorFromName } from '../rail/tile-look.ts';
import { shortUrl } from './site-menu.ts';
import { icon as glyph } from '../icons.ts';

/** A site's name as a tile shows it: its host without `www.`. */
export function siteName(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

/**
 * Pictures made from icons the host sent, as `blob:` addresses (the
 * window's own pages may show no others), freed when the page draws anew.
 */
export class IconUrls {
  #urls: string[] = [];

  /** A `blob:` address for `icon`, kept until `free`. */
  of(icon: SiteIcon): string | undefined {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(icon.data), (c) => c.charCodeAt(0));
    } catch {
      return undefined;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: icon.type }));
    this.#urls.push(url);
    return url;
  }

  /** Frees the addresses made so far. */
  free(): void {
    for (const url of this.#urls) URL.revokeObjectURL(url);
    this.#urls = [];
  }
}

/**
 * A site's mark: its icon, or the first letter of its name on a colour
 * from that name when it has none or the icon doesn't draw. Screen readers
 * skip it; the row or tile names the site.
 */
export function siteMark(
  url: string,
  icon: SiteIcon | undefined,
  icons: IconUrls,
): HTMLElement {
  const name = siteName(url);
  const mark = el('span', { className: 'new-tab-mark' });
  mark.setAttribute('aria-hidden', 'true');
  const letter = () => {
    mark.dataset.color = colorFromName(name);
    mark.replaceChildren(Array.from(name)[0]?.toUpperCase() ?? '?');
  };
  const src = icon && icons.of(icon);
  if (!src) {
    letter();
    return mark;
  }
  const image = el('img', { src, alt: '', width: 24, height: 24 });
  image.addEventListener('error', letter, { once: true });
  mark.append(image);
  return mark;
}

/** What a tile or row opens, and what it does on the keys of its own. */
export interface SiteLink {
  url: string;
  title: string;
  /** Kept across redraws so the keyboard stays on the same site. */
  focusKey: string;
  open(event: MouseEvent): void;
}

/** A tile: the site's mark and name, the page's title in its tooltip. */
export function siteTile(
  link: SiteLink,
  icon: SiteIcon | undefined,
  icons: IconUrls,
  remove: () => void,
): HTMLLIElement {
  const name = siteName(link.url);
  const tile = button('', link.open, { className: 'new-tab-tile' });
  tile.dataset.focusKey = link.focusKey;
  tile.title = link.title ? `${link.title}\n${shortUrl(link.url)}` : name;
  tile.setAttribute('aria-keyshortcuts', 'Delete');
  tile.setAttribute('aria-description', 'Press Delete to remove it.');
  tile.append(
    siteMark(link.url, icon, icons),
    el('span', { className: 'new-tab-name', textContent: name }),
  );
  auxOpen(tile, link);
  const close = button('', remove, { className: 'quiet new-tab-remove' });
  close.append(glyph('close'));
  close.tabIndex = -1;
  close.title = 'Remove from top sites (Delete)';
  close.setAttribute('aria-label', `Remove ${name} from top sites`);
  tile.addEventListener('keydown', (event) => {
    if (event.key !== 'Delete') return;
    event.preventDefault();
    remove();
  });
  return el('li', { className: 'new-tab-tile-item' }, tile, close);
}

/** A flat row: the site's mark, the page's title and its address. */
export function siteRow(
  link: SiteLink,
  icon: SiteIcon | undefined,
  icons: IconUrls,
): HTMLLIElement {
  const title = link.title.trim() || siteName(link.url);
  const row = button('', link.open, { className: 'new-tab-row' });
  row.dataset.focusKey = link.focusKey;
  row.title = link.url;
  row.append(
    siteMark(link.url, icon, icons),
    el('span', { className: 'new-tab-row-title', textContent: title }),
    el('span', {
      className: 'new-tab-row-url',
      textContent: shortUrl(link.url),
    }),
  );
  auxOpen(row, link);
  return el('li', {}, row);
}

/** A middle click opens the site in a new tab, as a Ctrl+click does. */
function auxOpen(element: HTMLElement, link: SiteLink): void {
  element.addEventListener('auxclick', (event) => {
    if (event.button === 1) link.open(event);
  });
  // Without this, a middle press scrolls the page instead.
  element.addEventListener('mousedown', (event) => {
    if (event.button === 1) event.preventDefault();
  });
}

/** A section of the page: a section label, a button after it, and its list. */
export function section(label: string, id: string) {
  const heading = el('h2', {
    className: 'section-label',
    id,
    textContent: label,
  });
  const head = el('div', { className: 'new-tab-head' }, heading);
  const list = el('ul', { className: 'new-tab-list' });
  list.setAttribute('aria-labelledby', id);
  const empty = el('p', { className: 'new-tab-empty', hidden: true });
  const element = el(
    'section',
    { className: 'new-tab-section' },
    head,
    list,
    empty,
  );
  element.setAttribute('aria-labelledby', id);
  return { element, head, list, empty };
}

/** Shows `text` in place of a section's list, or the list when undefined. */
export function showEmpty(
  part: { list: HTMLElement; empty: HTMLElement },
  text: string | undefined,
): void {
  part.empty.hidden = text === undefined;
  part.empty.textContent = text ?? '';
  part.list.hidden = text !== undefined;
}
