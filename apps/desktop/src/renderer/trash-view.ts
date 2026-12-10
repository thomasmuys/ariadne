import { TRASH_DAYS, type Page, type TrashedPage } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { createEmptyState } from './empty-state.ts';

export interface TrashViewOptions {
  /** The `<details>` element the trash is drawn in. */
  root: HTMLDetailsElement;
  api: Pick<AriadneBridge, 'call'>;
  /** Called after pages came back from the trash, to list them again. */
  onRestored(pages: Page[]): Promise<void>;
  onError(error: unknown): void;
  /** Project names by id, for pages trashed from a project. */
  projectName?(id: string): string | undefined;
  /** Opens the File archive, where files no page uses any more wait. */
  openArchive?(): void;
  /** Used for "days left"; tests pass a fixed clock. */
  now?(): number;
}

export interface TrashView {
  /** Fetches the trash again, after pages were deleted or restored. */
  refresh(): Promise<void>;
  /** Draws the list again, for example with new project names. */
  render(): void;
  /** Enables the buttons while the host is connected. */
  setConnected(connected: boolean): void;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a "Delete forever" or "Empty trash" press waits for the second. */
const ARM_MS = 3000;

/** "3 days left", counted from when the page went to the trash. */
export function daysLeft(trashedAt: string, now: number): string {
  const left = Math.ceil(
    (Date.parse(trashedAt) + TRASH_DAYS * DAY_MS - now) / DAY_MS,
  );
  if (left <= 1) return 'Deleted for good within a day';
  return `${left} days left`;
}

/** The line under a trashed page: its subpages, project and time left. */
export function trashMeta(
  item: TrashedPage,
  now: number,
  project: string | undefined,
): string {
  const parts: string[] = [];
  if (item.subpages === 1) parts.push('With 1 subpage');
  else if (item.subpages > 1) parts.push(`With ${item.subpages} subpages`);
  if (project) parts.push(`From ${project}`);
  parts.push(daysLeft(item.trashedAt, now));
  return parts.join(' · ');
}

interface ConfirmOptions {
  /** The button's text, and the question its first press asks. */
  text: string;
  ask: string;
  /** What it acts on, for screen readers, or '' when the text says it. */
  name: string;
  act: () => void;
  announce: (text: string) => void;
  /** Runs whenever the button stops asking. */
  settled: () => void;
}

/**
 * A button whose first press asks on the button itself and whose second,
 * within 3 s, acts: for steps that cannot be undone.
 */
function confirmButton(options: ConfirmOptions): HTMLButtonElement {
  const { text, ask, name, act, announce, settled } = options;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'danger small';
  button.textContent = text;
  // The visible text starts the name, so voice control finds it.
  const label = name ? `${text}, ${name}` : '';
  if (label) button.setAttribute('aria-label', label);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(timer);
    button.dataset.armed = 'false';
    button.textContent = text;
    if (label) button.setAttribute('aria-label', label);
    settled();
  };
  button.addEventListener('click', () => {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = ask;
      if (name) button.setAttribute('aria-label', `${ask} ${name}`);
      announce(`${ask} Press again to confirm; this cannot be undone.`);
      timer = setTimeout(disarm, ARM_MS);
      return;
    }
    disarm();
    act();
  });
  button.addEventListener('blur', () => {
    if (button.dataset.armed === 'true') disarm();
  });
  return button;
}

/** The section's fixed parts; the list is filled on each render. */
function skeleton() {
  const summary = document.createElement('summary');
  const heading = document.createElement('span');
  heading.className = 'sidebar-heading';
  heading.textContent = 'Trash';
  const count = document.createElement('span');
  count.className = 'trash-count';
  summary.append(heading, count);
  const note = document.createElement('p');
  note.className = 'trash-note';
  note.textContent = `Deleted pages stay here for ${TRASH_DAYS} days.`;
  const list = document.createElement('ul');
  list.className = 'trash-list';
  list.setAttribute('aria-label', 'Pages in the trash');
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  return { summary, count, note, list, announcer };
}

/** One trashed page with its Restore and Delete forever buttons. */
function trashEntry(
  item: TrashedPage,
  meta: string,
  restore: () => void,
  remove: (title: string) => HTMLButtonElement,
): HTMLLIElement {
  const title = item.title || 'Untitled';
  const li = document.createElement('li');
  li.className = 'trash-item';
  li.dataset.id = item.id;
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = title;
  label.title = title;
  const line = document.createElement('span');
  line.className = 'trash-meta';
  line.textContent = meta;
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = 'Restore';
  back.setAttribute('aria-label', `Restore, ${title}`);
  back.dataset.focusKey = `${item.id}:restore`;
  back.addEventListener('click', restore);
  const forever = remove(title);
  forever.dataset.focusKey = `${item.id}:delete`;
  const actions = document.createElement('span');
  actions.className = 'trash-actions';
  actions.append(back, forever);
  li.append(label, line, actions);
  return li;
}

/** Where focus was in the list before a redraw: the button and its row. */
function focusIn(list: HTMLElement): { key: string; row: number } | undefined {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !list.contains(active)) return;
  const row = [...list.children].findIndex((li) => li.contains(active));
  return { key: active.dataset.focusKey ?? '', row };
}

/**
 * Puts focus back on the same button, else on the row that took its row's
 * place (the next page, or the last one), else on `fallback`.
 */
function refocus(
  list: HTMLElement,
  was: { key: string; row: number },
  fallback: HTMLElement,
): void {
  const rows = [...list.children];
  const again =
    list.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(was.key)}"]`,
    ) ?? (rows[was.row] ?? rows.at(-1))?.querySelector<HTMLElement>('button');
  (again ?? fallback).focus();
}

/**
 * Whether the pointer is pressed inside `root`; `released` runs after the
 * click that follows letting go.
 */
function watchPointer(root: HTMLElement, released: () => void) {
  const state = { down: false };
  root.addEventListener('pointerdown', () => (state.down = true));
  const release = () => {
    if (!state.down) return;
    state.down = false;
    setTimeout(released);
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  return state;
}

/** The way to the File archive, under the trash; hidden without one. */
function archiveButton(openArchive: (() => void) | undefined) {
  const archive = document.createElement('button');
  archive.type = 'button';
  archive.className = 'quiet small trash-archive';
  archive.textContent = 'File archive';
  archive.title = 'Files no page uses any more';
  archive.hidden = !openArchive;
  archive.addEventListener('click', () => openArchive?.());
  return archive;
}

/**
 * The Trash section at the bottom of the sidebar: pages deleted in the last
 * 30 days, each with Restore and Delete forever, and Empty trash.
 */
export function createTrashView({
  root,
  api,
  onRestored,
  onError,
  projectName = () => undefined,
  openArchive,
  now = () => Date.now(),
}: TrashViewOptions): TrashView {
  let items: TrashedPage[] = [];
  /** Counts fetches and writes, so an older answer never replaces a newer one. */
  let requested = 0;
  /** Pages being restored or deleted: hidden until the host has answered. */
  const pending = new Set<string>();
  let connected = false;
  /** A redraw waits while the pointer is down or a button asks to confirm. */
  let redrawLater = false;

  const { summary, count, note, list, announcer } = skeleton();
  const announce = (text: string) => (announcer.textContent = text);
  const settled = () => {
    if (redrawLater) render();
  };
  const empty = confirmButton({
    text: 'Empty trash',
    ask: 'Empty trash?',
    name: '',
    act: () => void emptyTrash(),
    announce,
    settled,
  });
  empty.classList.add('trash-empty');
  // Nothing adds to the trash from here, so it has no action.
  const none = createEmptyState({
    text: `Nothing in the trash. Pages you delete stay here for ${TRASH_DAYS} days.`,
    compact: true,
  });
  root.replaceChildren(summary, note, list, none.element, empty, announcer);
  empty.after(archiveButton(openArchive));

  const pointer = watchPointer(root, settled);

  const shown = () => items.filter((item) => !pending.has(item.id));

  const entry = (item: TrashedPage) =>
    trashEntry(
      item,
      trashMeta(
        item,
        now(),
        item.projectId ? projectName(item.projectId) : undefined,
      ),
      () => void change([item.id], () => untrash(item)),
      (title) =>
        confirmButton({
          text: 'Delete forever',
          ask: 'Delete forever?',
          name: title,
          act: () => void change([item.id], () => deleteForever(item)),
          announce,
          settled,
        }),
    );

  function render(): void {
    if (pointer.down || root.querySelector('[data-armed="true"]')) {
      redrawLater = true;
      return;
    }
    redrawLater = false;
    const visible = shown();
    count.textContent = visible.length > 0 ? ` (${visible.length})` : '';
    const focused = focusIn(list);
    list.replaceChildren(...visible.map(entry));
    const nothing = visible.length === 0;
    // Empty trash is gone with the last page: keep focus in the section.
    if (nothing && document.activeElement === empty) summary.focus();
    for (const element of [note, list, empty]) element.hidden = nothing;
    none.show(nothing);
    for (const button of root.querySelectorAll('button')) {
      button.disabled = !connected;
    }
    if (focused) refocus(list, focused, summary);
  }

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    const result = await api.call('pages.listTrash');
    // A newer fetch or a write started since: its answer wins.
    if (ticket !== requested) return;
    items = result;
    render();
  }

  /** Hides `ids` at once and runs `write`; the list is fetched again after. */
  async function change(ids: string[], write: () => Promise<void>) {
    // Any fetch already on its way predates this write.
    requested++;
    for (const id of ids) pending.add(id);
    render();
    try {
      await write();
    } catch (error) {
      onError(error);
    } finally {
      for (const id of ids) pending.delete(id);
      await refresh().catch(onError);
    }
  }

  async function untrash(item: TrashedPage): Promise<void> {
    const { restored } = await api.call('pages.untrash', { id: item.id });
    announce(`Restored ${item.title || 'Untitled'}`);
    await onRestored(restored);
  }

  async function deleteForever(item: TrashedPage): Promise<void> {
    await api.call('pages.deleteForever', { id: item.id });
    announce(`Deleted ${item.title || 'Untitled'} for good`);
  }

  async function emptyTrash(): Promise<void> {
    // Only what the user saw: pages trashed since then stay.
    const ids = shown().map((item) => item.id);
    await change(ids, async () => {
      await api.call('pages.emptyTrash', { ids });
      announce('Emptied the trash');
    });
  }

  render();
  return {
    refresh,
    render,
    setConnected(value) {
      connected = value;
      render();
    },
  };
}
