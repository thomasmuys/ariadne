import { openingView } from './diagnostics/slow-window.ts';
import { didAction } from './tips/actions.ts';
import type { CommandKey, CommandRegistry } from './commands/registry.ts';
import { button, el } from './dom.ts';
import type { IconName } from './icons.ts';
import { drawNavRows, fillNavRow, navRowTitle } from './nav-row.ts';
import type { Shell } from './shell.ts';

/** A view that takes the page's place in the main area (runs, chat, browser). */
export interface MainAreaView<T> {
  readonly visible: boolean;
  show(target?: T): void | Promise<void>;
  hide(): void;
  /** For views that need the host: it connected or went away. */
  setConnected?(connected: boolean): void;
  /** Merges in what changed on the host while it was away. */
  catchUp?(): Promise<void>;
  /**
   * For views that show tasks or projects: they changed, or the project
   * chosen did. Draws again if it shows.
   */
  dataChanged?(): void;
}

/**
 * How a main-area view plugs into the window: the sidebar row that opens it
 * and the element it draws in. Its stylesheet goes in `styles/index.css`.
 */
export interface MainViewSpec {
  /**
   * The view's root id, the main area's `data-view` while it shows, and
   * `open-<name>` for its sidebar row.
   */
  name: string;
  /** The sidebar row's text and tooltip. */
  label: string;
  title: string;
  /**
   * The icon before the sidebar row's text. Left out by a view that opens
   * from a button of its own (`MainViewHooks.row`) and has no row.
   */
  icon?: IconName;
  /** The row's keyboard shortcut, shown at its end, such as `Ctrl J`. */
  shortcut?: string;
  /** The command key of its Open command, such as `shift+u`. */
  key?: CommandKey;
  /** The id of the sidebar row this one follows; the end when left out. */
  after?: string;
  /** The id of the sidebar row this one comes before, instead of `after`. */
  before?: string;
  /** What screen readers call the view's region. */
  region: string;
  /** Classes of the view's root, such as `view wide`. */
  className?: string;
  /** The row is off while the host is away, unless the view shows. */
  needsHost: boolean;
  /** More words the palette finds its Open command by. */
  keywords?: readonly string[];
  /**
   * Opens only from its Open command in the palette, with no sidebar row:
   * the developers' component gallery.
   */
  rowless?: boolean;
}

/** What a view plugin can open in the views around it. */
export interface MainViewLinks {
  openRun(id: string): void;
  openConversation(id: string): void;
  /** Opens Settings at a section, or a part of it (`usage#usage-plans`). */
  openSettings(target: string): void;
}

/**
 * A main-area view that needs nothing but the shell, and the links to
 * other views (see `views.ts`).
 */
export interface MainViewPlugin {
  spec: MainViewSpec;
  /**
   * Makes the button that opens it, in place of a sidebar row (a rail
   * button); the view then stays open when it is pressed again.
   */
  row?(shell: Shell): HTMLButtonElement;
  mount(
    root: HTMLElement,
    shell: Shell,
    links: MainViewLinks,
  ): MainAreaView<never>;
}

/** One registered view and the switch that shows it in the page's place. */
interface MainViewSwitch<T, V extends MainAreaView<T>> {
  view: V;
  show(target?: T): void;
  hide(): void;
}

export interface MainViewsOptions {
  main: HTMLElement;
  /** The sidebar's list of rows. */
  nav: HTMLElement;
  /** Leaves whatever else shows for the page; a view then takes its place. */
  showPages(): void;
  /** Hides what may not stay open beside a view, such as comments. */
  beforeShow(): void;
  /** Whether the host is connected now. */
  connected(): boolean;
  run(work: Promise<unknown>): void;
  /** Where each view adds its Open command. */
  commands: CommandRegistry;
}

interface MainViewHooks {
  /** Runs each time the view is hidden. */
  afterHide?(): void;
  /**
   * Runs instead of the row's own toggle when the row is clicked; `toggle`
   * is that toggle.
   */
  rowClick?(toggle: () => void): void;
  /**
   * A button elsewhere that opens the view in place of a new sidebar row,
   * such as the footer's Settings button.
   */
  row?: HTMLButtonElement;
  /**
   * The row only opens the view, for a row that names a place: pressed while
   * the view shows, it keeps the view instead of going back to the page.
   */
  keepOpen?: boolean;
}

/** The views that take the page's place, each registered from its own module. */
export interface MainViews {
  /** Registers a view. */
  add<T, V extends MainAreaView<T>>(
    spec: MainViewSpec,
    mount: (root: HTMLElement) => V,
    hooks?: MainViewHooks,
  ): MainViewSwitch<T, V>;
  /** Shows the registered view named `name`, such as `browser`. */
  show(name: string): void;
  /** Hides whichever registered view shows. */
  hideAll(): void;
  /** Whether a registered view shows. */
  readonly anyVisible: boolean;
  /** Turns the rows of views that need the host on or off, and tells the views. */
  setConnected(connected: boolean): void;
  /** Lets every view catch up after a reconnect. */
  catchUp(): Promise<unknown>;
  /** Tells every view that tasks, projects or the project chosen changed. */
  dataChanged(): void;
  /** The palette's commands, for views that add their own. */
  readonly commands: Pick<CommandRegistry, 'add'>;
}

/**
 * The main-area views: their sidebar rows and roots, the `data-view` the
 * stylesheets hide the page by, the rows' pressed state, their clicks and
 * their Open commands in the palette.
 */
export function createMainViews(options: MainViewsOptions): MainViews {
  const { main, nav, connected } = options;
  drawNavRows(nav);
  const entries: {
    name: string;
    view: MainAreaView<never>;
    row: HTMLButtonElement;
    show(): void;
    hide(): void;
    needsHost: boolean;
  }[] = [];

  function add<T, V extends MainAreaView<T>>(
    spec: MainViewSpec,
    mount: (root: HTMLElement) => V,
    { afterHide, rowClick, row: ownRow, keepOpen }: MainViewHooks = {},
  ): MainViewSwitch<T, V> {
    const { name, needsHost } = spec;
    const root = el('section', {
      id: name,
      hidden: true,
      ...(spec.className ? { className: spec.className } : {}),
    });
    root.setAttribute('aria-label', spec.region);
    main.append(root);
    const view = mount(root);
    const toggle = () => {
      if (!view.visible) show();
      else if (!keepOpen) options.showPages();
    };
    const onRowClick = () => (rowClick ? rowClick(toggle) : toggle());
    const row =
      ownRow ??
      newRow(spec, () => {
        didAction(`row:${name}`);
        onRowClick();
      });
    if (ownRow) ownRow.addEventListener('click', onRowClick);
    row.disabled = needsHost;
    row.setAttribute('aria-pressed', 'false');

    function show(target?: T): void {
      if (needsHost && !connected()) return;
      const opened = openingView(spec.label, name);
      options.showPages();
      options.beforeShow();
      main.dataset.view = name;
      row.setAttribute('aria-pressed', 'true');
      const shown = view.show(target);
      if (shown) options.run(shown);
      opened.done(shown);
    }

    function hide(): void {
      if (!view.visible) return;
      view.hide();
      if (main.dataset.view === name) delete main.dataset.view;
      row.setAttribute('aria-pressed', 'false');
      if (needsHost) row.disabled = !connected();
      afterHide?.();
    }

    options.commands.add({
      id: `view.${name}`,
      title: `Open ${spec.label}`,
      keywords: ['go', 'show', 'view', ...(spec.keywords ?? [])],
      ...(spec.key ? { key: spec.key } : {}),
      enabled: () => !needsHost || connected(),
      run: () => show(),
    });
    entries.push({ name, view, row, show: () => show(), hide, needsHost });
    return { view, show, hide };
  }

  /** The sidebar row that opens the view, placed by `before` or `after`. */
  function newRow(spec: MainViewSpec, onClick: () => void): HTMLButtonElement {
    const row = button('', onClick, {
      id: `open-${spec.name}`,
      className: 'nav-row',
      title: navRowTitle(spec.title, spec.shortcut),
    });
    if (spec.icon) fillNavRow(row, spec.icon, spec.label, spec.shortcut);
    else row.textContent = spec.label;
    // Kept out of the window: the view still sets its pressed state.
    if (spec.rowless) return row;
    const before = spec.before && nav.querySelector(`#${spec.before}`);
    const after = spec.after && nav.querySelector(`#${spec.after}`);
    if (before) before.before(row);
    else if (after) after.after(row);
    else nav.append(row);
    return row;
  }

  return {
    add,
    commands: options.commands,
    show(name) {
      entries.find((entry) => entry.name === name)?.show();
    },
    hideAll() {
      for (const entry of entries) entry.hide();
    },
    get anyVisible() {
      return entries.some((entry) => entry.view.visible);
    },
    setConnected(value) {
      for (const { view, row, needsHost } of entries) {
        if (needsHost) row.disabled = !value && !view.visible;
        view.setConnected?.(value);
      }
    },
    dataChanged() {
      for (const entry of entries) entry.view.dataChanged?.();
    },
    catchUp: () =>
      Promise.all(
        entries.map((entry) => entry.view.catchUp?.() ?? Promise.resolve()),
      ),
  };
}
