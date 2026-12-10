import { TRASH_DAYS, type Page, type TrashedPage } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';

export interface TrashViewOptions {
  /** The `<details>` element the trash is drawn in. */
  root: HTMLDetailsElement;
  api: Pick<AriadneBridge, 'call'>;
  /** Called after pages came back from the trash, to list them again. */
  onRestored(pages: Page[]): Promise<void>;
  onError(error: unknown): void;
  /** Project names by id, for pages trashed from a project. */
  projectName?(id: string): string | undefined;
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
  now = () => Date.now(),
}: TrashViewOptions): TrashView {
  let items: TrashedPage[] = [];
  /** Counts fetches and writes, so an older answer never replaces a newer one. */
  let requested = 0;
  /** Pages being restored or deleted: hidden until the host has answered. */
  const pending = new Set<string>();
  let connected = false;
  /** A list redraw waits while the pointer is down or a button is armed. */
  let held = false;
  let redrawLater = false;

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
  const empty = button('Empty trash', 'Empty trash', 'empty');
  empty.classList.add('trash-empty');
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  root.replaceChildren(summary, note, list, empty, announcer);

  root.addEventListener('pointerdown', () => (held = true));
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  function release(): void {
    if (!held) return;
    held = false;
    // After the click that follows this pointerup.
    setTimeout(() => {
      if (redrawLater) render();
    });
  }

  arm(empty, 'Empty trash?', '', () => void emptyTrash());

  function shown(): TrashedPage[] {
    return items.filter((item) => !pending.has(item.id));
  }

  function render(): void {
    if (held || root.querySelector('[data-armed="true"]')) {
      redrawLater = true;
      return;
    }
    redrawLater = false;
    const visible = shown();
    count.textContent = visible.length > 0 ? ` (${visible.length})` : '';
    const focused = list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.focusKey
      : undefined;
    if (visible.length === 0) {
      const none = document.createElement('li');
      none.className = 'trash-none';
      none.textContent = 'Nothing in the trash.';
      list.replaceChildren(none);
    } else {
      list.replaceChildren(...visible.map(entry));
    }
    empty.disabled = !connected || visible.length === 0;
    if (focused) {
      // The same button, else the next page's, else the section itself.
      const again =
        list.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(focused)}"]`,
        ) ??
        list.querySelector<HTMLElement>('button') ??
        summary;
      again.focus();
    }
  }

  function entry(item: TrashedPage): HTMLLIElement {
    const title = item.title || 'Untitled';
    const li = document.createElement('li');
    li.className = 'trash-item';
    li.dataset.id = item.id;
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = title;
    label.title = title;
    const meta = document.createElement('span');
    meta.className = 'trash-meta';
    const parts: string[] = [];
    if (item.subpages > 0) {
      parts.push(
        item.subpages === 1
          ? 'With 1 subpage'
          : `With ${item.subpages} subpages`,
      );
    }
    const project = item.projectId && projectName(item.projectId);
    if (project) parts.push(`From ${project}`);
    parts.push(daysLeft(item.trashedAt, now()));
    meta.textContent = parts.join(' · ');
    const restore = button(
      'Restore',
      `Restore, ${title}`,
      `${item.id}:restore`,
    );
    restore.addEventListener('click', () => void untrash(item));
    const remove = button(
      'Delete forever',
      `Delete forever, ${title}`,
      `${item.id}:delete`,
    );
    arm(remove, 'Delete forever?', title, () => void deleteForever(item));
    const actions = document.createElement('span');
    actions.className = 'trash-actions';
    actions.append(restore, remove);
    li.append(label, meta, actions);
    return li;
  }

  function button(text: string, label: string, key: string) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.dataset.focusKey = key;
    // The visible text starts the name, so voice control finds it.
    if (label !== text) element.setAttribute('aria-label', label);
    element.disabled = !connected;
    return element;
  }

  /**
   * The first press asks on the button itself; a second within 3 s acts.
   * `name` is the page it acts on, for screen readers.
   */
  function arm(
    element: HTMLButtonElement,
    ask: string,
    name: string,
    act: () => void,
  ) {
    const text = element.textContent ?? '';
    const label = element.getAttribute('aria-label');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const disarm = () => {
      clearTimeout(timer);
      element.dataset.armed = 'false';
      element.textContent = text;
      if (label) element.setAttribute('aria-label', label);
      else element.removeAttribute('aria-label');
      if (redrawLater) render();
    };
    element.addEventListener('click', () => {
      if (element.dataset.armed !== 'true') {
        element.dataset.armed = 'true';
        element.textContent = ask;
        if (name) element.setAttribute('aria-label', `${ask} ${name}`);
        announcer.textContent = `${ask} Press again to confirm; this cannot be undone.`;
        timer = setTimeout(disarm, ARM_MS);
        return;
      }
      disarm();
      act();
    });
    element.addEventListener('blur', () => {
      if (element.dataset.armed === 'true') disarm();
    });
  }

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    const result = await api.call('pages.trash');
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
    await change([item.id], async () => {
      const { restored } = await api.call('pages.untrash', { id: item.id });
      announcer.textContent = `Restored ${item.title || 'Untitled'}`;
      await onRestored(restored);
    });
  }

  async function deleteForever(item: TrashedPage): Promise<void> {
    await change([item.id], async () => {
      await api.call('pages.deleteForever', { id: item.id });
      announcer.textContent = `Deleted ${item.title || 'Untitled'} for good`;
    });
  }

  async function emptyTrash(): Promise<void> {
    // Only what the user saw: pages trashed since then stay.
    const ids = shown().map((item) => item.id);
    await change(ids, async () => {
      await api.call('pages.emptyTrash', { ids });
      announcer.textContent = 'Emptied the trash';
    });
  }

  render();
  return {
    refresh,
    render,
    setConnected(value) {
      connected = value;
      for (const element of root.querySelectorAll('button')) {
        element.disabled = !connected;
      }
      empty.disabled = !connected || shown().length === 0;
    },
  };
}
