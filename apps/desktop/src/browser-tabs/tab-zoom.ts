import type { BrowserTab } from './browser-state.ts';
import type { TabPage } from './tab-page.ts';
import {
  siteOf,
  zoomPercent,
  zoomStep,
  type SiteZoom,
  type ZoomChange,
} from './zoom.ts';

/** What `TabZoom` reads and changes of one window's tabs. */
export interface ZoomedTabs {
  tab(id: string): BrowserTab | undefined;
  tabs(): readonly BrowserTab[];
  /** The tab's page, if it has one, alive or not. */
  page(id: string): TabPage | undefined;
  /** The tab's page while it shows a web page that can zoom. */
  shownPage(id: string): TabPage | undefined;
  /** Changes a tab's fields; false when nothing changed. */
  update(id: string, change: Partial<BrowserTab>): boolean;
  /** Sends the tabs to the window. */
  sync(): void;
}

/**
 * Zoom in one window's tabs: each site is zoomed in its profile, the same
 * in every tab and window showing it (`SiteZoom` is shared).
 */
export class TabZoom {
  readonly #zoom: SiteZoom;
  readonly #tabs: ZoomedTabs;
  /** Stops following zoom changes; the window is gone. */
  readonly stop: () => void;

  constructor(zoom: SiteZoom, tabs: ZoomedTabs) {
    this.#zoom = zoom;
    this.#tabs = tabs;
    this.stop = zoom.onChange((profile, site) => this.#changed(profile, site));
  }

  /** Zooms the tab's site in its profile, in every tab and window showing it. */
  step(id: string, change: ZoomChange): void {
    const tab = this.#tabs.tab(id);
    const site = tab && this.#tabs.shownPage(id) ? siteOf(tab.url) : undefined;
    if (!tab || !site) return;
    const zoom = this.#zoom;
    zoom.set(tab.profile, site, zoomStep(zoom.get(tab.profile, site), change));
  }

  /** Gives a tab's page its site's zoom; true when the bar must show another. */
  apply(id: string): boolean {
    const tab = this.#tabs.tab(id);
    const page = this.#tabs.page(id);
    if (!tab || !page?.alive) return false;
    const site = siteOf(tab.url);
    const factor = site ? this.#zoom.get(tab.profile, site) : 1;
    page.setZoom(factor);
    return this.#tabs.update(id, { zoom: zoomPercent(factor) });
  }

  #changed(profile: string, site: string): void {
    const showing = this.#tabs
      .tabs()
      .filter((tab) => tab.profile === profile && siteOf(tab.url) === site);
    const changed = showing.filter((tab) => this.apply(tab.id));
    if (changed.length > 0) this.#tabs.sync();
  }
}
