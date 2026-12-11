import { button, el } from '../dom.ts';
import { createPopoverMenu, type PopoverMenu } from '../popover-menu.ts';
import { latestAnswer } from '../latest-answer.ts';

/** One site in a History or Bookmarks list. */
export interface SiteRow {
  url: string;
  title: string;
  /** Said after the address, such as when it was visited. */
  note?: string;
}

export interface SiteMenuOptions {
  /** The button that opens the popover. */
  toggle: HTMLButtonElement;
  panel: HTMLElement;
  /** What the popover is, such as History. */
  label: string;
  /** Placeholder of the search field. */
  placeholder: string;
  /** What the list says when it is empty, for what was typed. */
  empty(query: string): string;
  /** The rows for what was typed (empty for all). */
  load(query: string): Promise<SiteRow[]>;
  /** Opens a site where the user browses. */
  open(url: string): void;
  /** A button on each row that takes it off the list, if the list has one. */
  remove?: { text: string; run(row: SiteRow): Promise<void> };
  onError(error: unknown): void;
}

export interface SiteMenu {
  popover: PopoverMenu;
  /** Shows the popover's heading, such as the profile's name after it. */
  setHeading(text: string): void;
  /** Loads the list again, if it is open. */
  refresh(): void;
  /** Where buttons below the list (Clear) go. */
  foot: HTMLElement;
}

/** How long typing waits before the list is searched. */
const SEARCH_DELAY_MS = 120;

/** A site's address as a row shows it: without `https://` and a lone `/`. */
export function shortUrl(url: string): string {
  return url.replace(/^https:\/\//, '').replace(/^([^/]*)\/$/, '$1');
}

/**
 * A popover with a search field over a list of sites, each opening where
 * the user browses. Only the user's own actions (opening, typing, removing)
 * redraw it, and an answer to an older search is dropped.
 */
export function createSiteMenu(options: SiteMenuOptions): SiteMenu {
  const { toggle, panel } = options;
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', options.label);

  const heading = el('p', {
    className: 'browser-site-label',
    textContent: options.label,
  });
  const search = el('input', {
    type: 'search',
    className: 'field small',
    placeholder: options.placeholder,
    autocomplete: 'off',
    spellcheck: false,
  });
  search.setAttribute('aria-label', `Search ${options.label.toLowerCase()}`);
  const list = el('ul', { className: 'browser-site-list' });
  list.setAttribute('aria-label', options.label);
  const status = el('p', { className: 'browser-site-empty' });
  status.setAttribute('role', 'status');
  const foot = el('div', { className: 'browser-site-foot' });
  panel.append(heading, search, list, status, foot);

  const searches = latestAnswer();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const popover = createPopoverMenu({
    button: toggle,
    panel,
    onShow: () => {
      search.value = '';
      load();
    },
  });

  function load(): void {
    clearTimeout(timer);
    const mine = searches.ask();
    // Closed meanwhile: a search typed just before needs no answer.
    if (panel.hidden) return;
    const query = search.value.trim();
    options.load(query).then(
      (rows) => {
        if (!mine.stale() && !panel.hidden) render(rows, query);
      },
      (error: unknown) => {
        if (!mine.stale() && !panel.hidden) options.onError(error);
      },
    );
  }

  function makeRow(row: SiteRow): HTMLLIElement {
    const title = el('span', {
      className: 'browser-site-title',
      textContent: row.title || shortUrl(row.url),
    });
    const where = el('span', {
      className: 'browser-site-url',
      textContent: shortUrl(row.url),
    });
    const parts: (Node | string)[] = [title, where];
    if (row.note) {
      parts.push(el('span', { className: 'browser-site-note' }, row.note));
    }
    const open = button('', () => {
      popover.hide(false);
      options.open(row.url);
    });
    open.className = 'browser-site-open';
    open.title = row.url;
    open.replaceChildren(...parts);
    const item = el('li', {}, open);
    const { remove } = options;
    if (remove) {
      const removeButton = button(remove.text, () => {
        // Keep the keyboard in the list once the row is gone.
        search.focus();
        remove.run(row).then(load, options.onError);
      });
      removeButton.className = 'quiet small';
      removeButton.setAttribute(
        'aria-label',
        `${remove.text}, ${row.title || shortUrl(row.url)}`,
      );
      item.append(removeButton);
    }
    return item;
  }

  function render(rows: SiteRow[], query: string): void {
    list.replaceChildren(...rows.map(makeRow));
    status.textContent = rows.length === 0 ? options.empty(query) : '';
    status.hidden = rows.length > 0;
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, SEARCH_DELAY_MS);
  });
  wireArrows(search, list);

  return {
    popover,
    foot,
    setHeading: (text) => (heading.textContent = text),
    refresh: () => {
      if (!panel.hidden) load();
    },
  };
}

/** Down from the search field goes into the list; up and down move along it. */
function wireArrows(search: HTMLInputElement, list: HTMLElement): void {
  const rows = () => [
    ...list.querySelectorAll<HTMLButtonElement>('.browser-site-open'),
  ];
  search.addEventListener('keydown', (event) => {
    const [first] = rows();
    if (event.key !== 'ArrowDown' || !first) return;
    event.preventDefault();
    first.focus();
  });
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    (all[next] ?? (next < 0 ? search : all[at]))?.focus();
  });
}
