import { button, el } from '../dom.ts';
import type { MainAreaView, MainViews, MainViewSpec } from '../main-view.ts';
import { dialogOpen } from '../modal.ts';
import { findKeyAction } from '../page-find/find-keys.ts';
import { isMac } from '../shell.ts';
import { createViewHead } from '../view-head.ts';
import {
  groupSections,
  type SettingsContext,
  type SettingsPart,
  type SettingsSection,
} from './settings-section.ts';
import {
  createSettingsSearch,
  type SettingHit,
  type SettingsSearch,
} from './settings-search.ts';

const SETTINGS_VIEW: MainViewSpec = {
  name: 'settings',
  label: 'Settings',
  title: 'Settings',
  region: 'Settings',
  className: 'view wide',
  needsHost: false,
  keywords: ['preferences', 'options', 'configuration'],
};

/**
 * Settings, shown on a section by its id (the first one by default), or on
 * a part of it as `section#anchor`, such as one connection's row.
 */
export interface SettingsView extends MainAreaView<string> {
  /** The section shown, or shown last. */
  readonly current: string;
  show(target?: string): void;
}

export interface SettingsViewOptions {
  root: HTMLElement;
  sections: readonly SettingsSection[];
  /** What each section gets, less what the view adds for each one. */
  context: Omit<SettingsContext, 'attention' | 'title'>;
  /** Says which sections need the user now, in Settings' order; `[]` clears it. */
  flag(needs: readonly SettingsNeed[]): void;
}

/** A section that needs the user, and why (a failed backup, an update). */
export interface SettingsNeed {
  /** The section's id, which `open` takes. */
  id: string;
  /** The section's name, as the Settings sidebar shows it. */
  label: string;
  reason: string;
}

interface Pane {
  section: SettingsSection;
  row: HTMLButtonElement;
  pane: HTMLElement;
  title: HTMLHeadingElement;
  part: SettingsPart;
}

/**
 * The Settings page: a sidebar of sections in groups, and the chosen
 * section beside it. Every section is drawn once at start, so one that
 * needs the user (a failed backup) can say so while Settings is closed.
 */
export function createSettingsView(options: SettingsViewOptions): SettingsView {
  const { root, sections, context } = options;
  const search = createSettingsSearch({
    sections,
    commands: context.commands,
    mac: isMac(),
    onSearching(searching, restore) {
      body.hidden = searching;
      if (searching) leave();
      else if (visible && restore) select(current, 'none');
    },
    open: openHit,
  });
  const head = createViewHead(search.field);
  head.title.textContent = 'Settings';
  const nav = el('nav', { className: 'settings-nav' });
  nav.setAttribute('aria-label', 'Settings sections');
  const panes = el('div', { className: 'settings-panes' });
  const body = el('div', { className: 'settings-body' }, nav, panes);
  root.append(head.element, search.results, body);

  const reasons = new Map<string, string>();
  const drawn: Pane[] = [];
  let visible = false;
  let current = sections[0]?.id ?? '';
  /** The section on screen, told when it is left. */
  let shown: Pane | undefined;

  for (const { group, sections: inGroup } of groupSections(sections)) {
    const heading = el('h2', {
      className: 'settings-group',
      textContent: group,
    });
    nav.append(heading, ...inGroup.map((section) => draw(section).row));
  }

  function draw(section: SettingsSection): Pane {
    const { row, pane, title, body } = paneParts(section, () =>
      select(section.id, 'row'),
    );
    panes.append(pane);
    const part =
      section.mount(body, {
        ...context,
        attention: (reason) => attention(section.id, reason),
        title,
      }) ?? {};
    const entry = { section, row, pane, title, part };
    drawn.push(entry);
    // A section can ask while it draws, before its row is in `drawn`.
    markAttention(row, reasons.get(section.id));
    return entry;
  }

  function attention(id: string, reason: string | undefined): void {
    if (reason === undefined) reasons.delete(id);
    else reasons.set(id, reason);
    const row = drawn.find((entry) => entry.section.id === id)?.row;
    if (row) markAttention(row, reason);
    options.flag(needsOf(sections, reasons));
  }

  /** Shows section `id`; `focus` says what takes the keyboard. */
  function select(id: string, focus: 'row' | 'title' | 'none'): void {
    const chosen = drawn.find((entry) => entry.section.id === id);
    if (!chosen) return;
    if (shown !== chosen) leave();
    current = id;
    shown = chosen;
    markChosen(drawn, chosen);
    chosen.part.show?.();
    if (focus === 'row') chosen.row.focus();
    else if (focus === 'title') chosen.title.focus();
  }

  /** Shows the section of a search hit, on its setting when it has one. */
  function openHit(hit: SettingHit): void {
    select(hit.section.id, 'title');
    if (hit.setting && shown) reveal(shown.pane, hit.setting.anchor, true);
  }

  /** The shown section closes what it opened (AGENTS.md: cancel what is closed). */
  function leave(): void {
    shown?.part.hide?.();
    shown = undefined;
  }

  // Up and Down move between the sidebar's rows.
  nav.addEventListener('keydown', (event) => {
    const next = nextRow(drawn, event);
    if (next) select(next.section.id, 'row');
  });
  // Ctrl+F (Cmd+F) searches Settings, unless a dialog is over it.
  onFindKey(
    () => visible && root.isConnected,
    () => shown?.pane,
    search,
  );
  addSectionCommands(context, sections, () => {
    context.open(current);
    search.focus();
  });

  return {
    get visible() {
      return visible;
    },
    get current() {
      return current;
    },
    show(target) {
      visible = true;
      root.hidden = false;
      const [id, anchor] = target?.split('#') ?? [];
      const known = drawn.some((entry) => entry.section.id === id);
      // A search in force stays, unless a section was asked for.
      if (known) search.clear(false);
      else if (search.searching) {
        search.focus();
        return;
      }
      select(known && id ? id : current, known ? 'title' : 'row');
      if (known && anchor && shown) reveal(shown.pane, anchor);
    },
    hide() {
      if (!visible) return;
      leave();
      visible = false;
      root.hidden = true;
    },
    setConnected(connected) {
      for (const { part } of drawn) part.setConnected?.(connected);
      if (visible && connected && !search.searching) select(current, 'none');
    },
  };
}

/** A section's sidebar row and its pane, with the title and an empty body. */
function paneParts(section: SettingsSection, onSelect: () => void) {
  const row = button(section.label, onSelect, {
    className: 'settings-row',
    id: `settings-row-${section.id}`,
  });
  const title = el('h2', {
    className: 'settings-title',
    id: `settings-${section.id}-title`,
    textContent: section.label,
    tabIndex: -1,
  });
  const pane = el(
    'section',
    { className: 'settings-pane', id: `settings-${section.id}`, hidden: true },
    title,
  );
  pane.setAttribute('aria-labelledby', title.id);
  if (section.description) {
    pane.append(
      el('p', {
        className: 'settings-intro',
        textContent: section.description,
      }),
    );
  }
  const body = el('div', { className: 'settings-fields' });
  pane.append(body);
  return { row, pane, title, body };
}

/** The element named `anchor` in `pane`, unless hidden inside it. */
function findAnchor(
  pane: HTMLElement,
  anchor: string,
): HTMLElement | undefined {
  const target = pane.querySelector<HTMLElement>(`#${CSS.escape(anchor)}`);
  // Hidden inside the pane means not on this computer; the pane itself
  // is hidden whenever another section shows.
  for (let at = target; at && at !== pane; at = at.parentElement) {
    if (at.hidden) return undefined;
  }
  return target ?? undefined;
}

/**
 * Takes the keyboard to the part of `pane` named `anchor` (or the first of
 * several, by spaces, that is drawn): the element itself, or the first
 * control in it. `found` marks it a moment, for a
 * setting opened from search.
 */
function reveal(pane: HTMLElement, anchor: string, found = false): void {
  // Several anchors, by spaces: the first one drawn.
  const target = anchor
    .split(' ')
    .map((one) => findAnchor(pane, one))
    .find((one) => one !== undefined);
  if (!target) return;
  target.scrollIntoView({ block: 'center' });
  focusIn(target);
  if (!found) return;
  // Again within the glow: start it over.
  delete target.dataset.found;
  void target.offsetWidth;
  target.dataset.found = 'true';
  target.addEventListener('animationend', () => delete target.dataset.found, {
    once: true,
  });
}

/**
 * Ctrl+F (Cmd+F) while Settings is `active`, unless a dialog is open: the
 * search box, or the shown section's own search (Help's) while the keyboard
 * is in that section.
 */
function onFindKey(
  active: () => boolean,
  shown: () => HTMLElement | undefined,
  search: Pick<SettingsSearch, 'focus' | 'searching'>,
): void {
  document.addEventListener('keydown', (event) => {
    if (!active() || event.defaultPrevented || dialogOpen()) return;
    if (findKeyAction(event, isMac()) !== 'find') return;
    event.preventDefault();
    const pane = shown();
    const own = pane?.querySelector<HTMLInputElement>('input[type="search"]');
    if (own && !search.searching && pane?.contains(document.activeElement)) {
      own.focus();
      own.select();
    } else search.focus();
  });
}

/** Focuses `target` if it takes focus, else the first control in it. */
function focusIn(target: HTMLElement): void {
  const control = target.matches(FOCUSABLE)
    ? target
    : target.querySelector<HTMLElement>(FOCUSABLE);
  if (control) {
    control.focus();
    return;
  }
  // A control that can't take focus now (offline) leaves it on the title.
  if (target.matches('button, input, select, textarea')) return;
  // A heading or holder with no control: focus it without a tab stop.
  target.tabIndex = -1;
  target.focus();
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** The row Up or Down moves to from the focused one, wrapping around. */
function nextRow(
  drawn: readonly Pane[],
  event: KeyboardEvent,
): Pane | undefined {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return undefined;
  const at = drawn.findIndex((entry) => entry.row === document.activeElement);
  if (at < 0) return undefined;
  event.preventDefault();
  const step = event.key === 'ArrowDown' ? 1 : -1;
  return drawn[(at + step + drawn.length) % drawn.length];
}

/** Shows `chosen`'s pane and marks its row; hides the rest. */
function markChosen(drawn: readonly Pane[], chosen: Pane): void {
  for (const entry of drawn) {
    const isChosen = entry === chosen;
    entry.pane.hidden = !isChosen;
    if (isChosen) entry.row.setAttribute('aria-current', 'page');
    else entry.row.removeAttribute('aria-current');
  }
}

/**
 * A palette command for each section ("Open Settings: Backups"), and
 * Search settings, which runs `search`.
 */
function addSectionCommands(
  context: Pick<SettingsContext, 'commands' | 'open'>,
  sections: readonly SettingsSection[],
  search: () => void,
): void {
  context.commands.add({
    id: 'settings.search',
    title: 'Search settings',
    keywords: ['find', 'preferences', 'options'],
    run: search,
  });
  for (const section of sections) {
    context.commands.add({
      id: `settings.${section.id}`,
      title: `Open Settings: ${section.label}`,
      keywords: ['settings', 'preferences', ...(section.keywords ?? [])],
      run: () => context.open(section.id),
    });
  }
}

/** The sections with a reason in `reasons`, in the sidebar's order. */
function needsOf(
  sections: readonly SettingsSection[],
  reasons: ReadonlyMap<string, string>,
): SettingsNeed[] {
  return groupSections(sections).flatMap((group) =>
    group.sections.flatMap((section) => {
      const reason = reasons.get(section.id);
      return reason ? [{ id: section.id, label: section.label, reason }] : [];
    }),
  );
}

/** Marks a button while something behind it needs the user. */
function markAttention(target: HTMLElement, reason: string | undefined): void {
  if (reason) {
    target.dataset.attention = 'true';
    target.setAttribute('aria-description', reason);
  } else {
    delete target.dataset.attention;
    target.removeAttribute('aria-description');
  }
}

export interface AddSettingsOptions extends Omit<
  SettingsContext,
  'attention' | 'title' | 'open' | 'openView'
> {
  views: MainViews;
  sections: readonly SettingsSection[];
  /** The rail's Settings button, which opens and closes the view. */
  button: HTMLButtonElement;
  /** Hears which sections need the user, each time that changes. */
  onNeeds?(needs: readonly SettingsNeed[]): void;
}

/**
 * Adds Settings to the main area, opened by the rail's button and the
 * palette. Returns what opens it, on section `id` when given.
 */
export function addSettings(
  options: AddSettingsOptions,
): (id?: string) => void {
  const {
    views,
    sections,
    button: settingsButton,
    onNeeds,
    ...shared
  } = options;
  // Called only after `views.add` returns: no section opens Settings while
  // it is mounted.
  const open = (id?: string) => settingsSwitch.show(id);
  const settingsSwitch = views.add<string, SettingsView>(
    SETTINGS_VIEW,
    (root) =>
      createSettingsView({
        root,
        sections,
        context: { ...shared, open, openView: (name) => views.show(name) },
        flag(needs) {
          const reasons = needs.map((need) => need.reason).join(' ');
          flagButton(settingsButton, reasons || undefined);
          onNeeds?.(needs);
        },
      }),
    { row: settingsButton },
  );
  return open;
}

/**
 * Marks the Settings button, with a tooltip, while a section needs the
 * user; the tooltip goes back to the button's name after.
 */
function flagButton(
  target: HTMLButtonElement,
  reason: string | undefined,
): void {
  markAttention(target, reason);
  target.title = reason ?? target.getAttribute('aria-label') ?? '';
}
