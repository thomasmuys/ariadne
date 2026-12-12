import type { DatabaseViewSettings, Property } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import {
  createFilterChips,
  createFilterToggle,
  type FilterChips,
  type FilterToggle,
} from '../../tasks/task-filter-menu.ts';
import type { DatabaseViews } from './database-views.ts';
import { DisplayPanel } from './display-panel.ts';
import { FilterPanel } from './filter-panel.ts';
import { conditionCount, itemText } from './filter-words.ts';
import { SortPanel } from './sort-panel.ts';
import { sortText } from './sorts.ts';
import { ViewTabs } from './view-tabs.ts';

/*
 * The toolbar row above a database's rows (#997): the views' tabs, then
 * Filter, Sort and Display, each a popover, and a search that narrows the
 * rows as you type. Filters in use show as chips under it, each removing
 * its filter. Search belongs to the window, not the view.
 */

export interface ViewToolbarOptions {
  views: DatabaseViews;
  properties(): readonly Property[];
  connected(): boolean;
  /** The words in the search changed. */
  searched(words: string): void;
  run(work: Promise<unknown>): void;
}

type Menu = 'filter' | 'sort' | 'display';

const SEARCH_MS = 120;

export class ViewToolbar {
  readonly element: HTMLElement;
  readonly tabs: ViewTabs;
  #options: ViewToolbarOptions;
  #filter: FilterPanel;
  #sort: SortPanel;
  #display: DisplayPanel;
  #toggles: Record<Menu, FilterToggle>;
  #search = el('input', {
    className: 'field small db-search',
    type: 'search',
    placeholder: 'Search',
  });
  #typing: ReturnType<typeof setTimeout> | undefined;
  #chips: FilterChips;
  #clear: HTMLButtonElement;
  #filters: HTMLElement;
  #actions: HTMLElement;
  /** The view whose settings the menus show. */
  #drawnView: string | undefined;

  constructor(options: ViewToolbarOptions) {
    this.#options = options;
    this.tabs = this.#makeTabs();
    const properties = options.properties;
    this.#filter = new FilterPanel({
      properties,
      filter: () => this.#settings()?.filter ?? { join: 'and', items: [] },
      change: (filter) => this.#change((s) => ({ ...s, filter })),
    });
    this.#sort = new SortPanel({
      properties,
      sorts: () => this.#settings()?.sorts ?? [],
      change: (sorts) => this.#change((s) => ({ ...s, sorts })),
    });
    this.#display = new DisplayPanel({
      properties,
      settings: () => this.#settings(),
      change: (next) => this.#change(() => next),
    });
    this.#toggles = this.#makeToggles();
    this.#chips = createFilterChips<string>(
      (key) => this.#removeItem(Number(key)),
      () => this.#toggles.filter.toggle,
    );
    this.#clear = button('Clear', () => this.#clearFilters(), {
      className: 'clear-filters',
      title: 'Clear all filters',
    });
    this.#filters = el(
      'div',
      { className: 'task-filter-menu db-view-chips' },
      this.#chips.element,
      this.#clear,
    );
    const actions = (this.#actions = el(
      'div',
      { className: 'db-view-actions' },
      this.#toggles.filter.group,
      this.#toggles.sort.group,
      this.#toggles.display.group,
      this.#searchBox(),
    ));
    const row = el(
      'div',
      { className: 'db-view-bar' },
      this.tabs.element,
      actions,
    );
    this.element = el(
      'div',
      { className: 'db-view-toolbar' },
      row,
      this.#filters,
    );
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', 'Views');
  }

  /** Adds `elements` (New and its templates, #914) after the search. */
  addActions(...elements: HTMLElement[]): void {
    this.#actions.append(...elements);
  }

  /** Whether a popover, menu or rename field is open. */
  get busy(): boolean {
    return (
      this.tabs.busy ||
      Object.values(this.#toggles).some((toggle) => toggle.popover.open)
    );
  }

  /** Draws what changed; popovers open keep what they show. */
  draw(): void {
    const view = this.#options.views.current();
    const settings = view?.settings;
    // Another view shows (deleted elsewhere): its menus are not the old's.
    if (view?.id !== this.#drawnView) {
      this.#drawnView = view?.id;
      this.close();
    }
    this.tabs.draw();
    const { filter, sort, display } = this.#toggles;
    filter.count(settings ? conditionCount(settings.filter) : 0);
    sort.count(settings?.sorts.length ?? 0);
    sort.toggle.title = (settings?.sorts ?? [])
      .flatMap((s) => sortText(this.#options.properties(), s) ?? [])
      .join('; ');
    this.#drawChips(settings);
    // An open menu draws only after its own changes, never under the keys.
    if (!filter.popover.open) this.#filter.draw();
    if (!sort.popover.open) this.#sort.draw();
    if (!display.popover.open) this.#display.draw();
    for (const toggle of Object.values(this.#toggles)) {
      toggle.toggle.disabled = !view;
    }
  }

  open(menu: Menu): void {
    const toggle = this.#toggles[menu];
    if (!toggle.popover.open) toggle.popover.show();
  }

  focusSearch(): void {
    this.#search.focus();
    this.#search.select();
  }

  /** Empties the search: another database shows. */
  clearSearch(): void {
    clearTimeout(this.#typing);
    this.#search.value = '';
  }

  /** Closes the popovers. */
  close(): void {
    for (const toggle of Object.values(this.#toggles)) {
      toggle.popover.hide(false);
    }
  }

  #settings(): DatabaseViewSettings | undefined {
    return this.#options.views.current()?.settings;
  }

  #change(update: (s: DatabaseViewSettings) => DatabaseViewSettings): void {
    if (this.#options.connected()) this.#options.views.change(update);
  }

  #makeTabs(): ViewTabs {
    const { views, run } = this.#options;
    return new ViewTabs({
      views: () => views.list(),
      current: () => views.current(),
      connected: this.#options.connected,
      choose: (id) => views.choose(id),
      create: () =>
        run(
          views.create().then((view) => {
            if (view) this.tabs.startRename(view.id);
          }),
        ),
      rename: (id, name) => run(views.rename(id, name)),
      duplicate: (id) => run(views.duplicate(id)),
      move: (id, step) =>
        run(views.move(id, step).then(() => this.tabs.focus())),
      remove: (id) => run(views.remove(id).then(() => this.tabs.focus())),
    });
  }

  #makeToggles(): Record<Menu, FilterToggle> {
    const toggles = {
      filter: createFilterToggle({
        panelId: 'db-filter-panel',
        onShow: () => this.#filter.draw(),
      }),
      sort: createFilterToggle({
        label: 'Sort',
        panelId: 'db-sort-panel',
        panelLabel: 'Sorts',
        onShow: () => this.#sort.draw(),
      }),
      display: createFilterToggle({
        label: 'Display',
        panelId: 'db-display-panel',
        panelLabel: 'Display options',
        onShow: () => this.#display.draw(),
      }),
    };
    toggles.filter.panel.append(this.#filter.element);
    toggles.sort.panel.append(this.#sort.element);
    toggles.display.panel.append(this.#display.element);
    for (const name of ['filter', 'sort', 'display'] as const) {
      const { toggle, panel } = toggles[name];
      toggle.classList.add('quiet', 'with-icon');
      toggle.prepend(icon(name));
      panel.classList.add('db-view-panel');
    }
    return toggles;
  }

  #searchBox(): HTMLElement {
    const search = this.#search;
    search.setAttribute('aria-label', 'Search in this database');
    search.addEventListener('input', () => {
      clearTimeout(this.#typing);
      this.#typing = setTimeout(
        () => this.#options.searched(search.value),
        SEARCH_MS,
      );
    });
    search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !search.value) return;
      event.preventDefault();
      event.stopPropagation();
      this.clearSearch();
      this.#options.searched('');
    });
    return el('label', { className: 'db-search-box' }, icon('search'), search);
  }

  #removeItem(at: number): void {
    this.#change((s) => ({
      ...s,
      filter: { ...s.filter, items: s.filter.items.filter((_, i) => i !== at) },
    }));
  }

  #clearFilters(): void {
    this.#change((s) => ({ ...s, filter: { join: s.filter.join, items: [] } }));
    this.#toggles.filter.toggle.focus();
  }

  #drawChips(settings: DatabaseViewSettings | undefined): void {
    const properties = this.#options.properties();
    const items = settings?.filter.items ?? [];
    // A chip's key is its place: removing one shifts the rest.
    this.#chips.render(
      items.map((item, at) => ({
        key: String(at),
        text: itemText(properties, item),
      })),
    );
    this.#clear.hidden = items.length === 0;
    this.#filters.hidden = items.length === 0;
  }
}
