import type {
  Page,
  Project,
  SharedEntry,
  SharedFolderState,
  SharedListing,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer, type LatestAnswer } from '../latest-answer.ts';
import type { ShowNotice } from '../notice.ts';
import {
  createLinkPanel,
  type LinkPanel,
} from '../project-files/link-panel.ts';
import { isMac } from '../shell.ts';
import {
  createVirtualList,
  markPosition,
  type VirtualList,
} from '../virtual-list/virtual-list.ts';
import type { SharedFolderFollower } from './follow-shared-folder.ts';
import {
  crumbs,
  keepPicked,
  listKey,
  NOTHING_PICKED,
  statusText,
  parentOf,
  pickAll,
  pickedEntries,
  pickOnly,
  pickRange,
  rowAfter,
  togglePick,
  type ListKey,
  type Picked,
} from './list-state.ts';
import { listenForFiles } from './parts/adding.ts';
import { deleteShared } from './parts/deleting.ts';
import { FolderWatch } from './parts/folder-watch.ts';
import {
  buildListDom,
  drawTrail,
  stateButtons,
  type ListDom,
} from './parts/list-dom.ts';
import { drawRow, renameField, rowStamp } from './parts/rows.ts';
import { filesText } from './shared-text.ts';

/** Where the window remembers whether the list is open. */
const OPEN_KEY = 'sharedFiles.open';

export interface SharedListOptions {
  api: Pick<
    AriadneBridge,
    | 'call'
    | 'onHostEvent'
    | 'pathForFile'
    | 'openProjectFile'
    | 'trashSharedFiles'
  >;
  follower: Pick<SharedFolderFollower, 'get' | 'onChange'>;
  showNotice: ShowNotice;
  /** **Make a shared folder**, or **Make it again**. */
  make(projectId: string): void;
  /** **Choose a folder…**, or **Find it…** for one that went. */
  choose(projectId: string): void;
  /** The project's pages, for **Link in page…** to link into. */
  pages(projectId: string): readonly Page[];
  openPage(id: string): void;
  onError(error: unknown): void;
}

export interface SharedList {
  /** The home's Shared files section. */
  readonly element: HTMLElement;
  /** Shows a project's shared files, at its top folder when the project changed. */
  show(project: Project): void;
  /** Stops watching the folder and drops answers on their way. */
  hide(): void;
  /** Opens the list, scrolls to it and puts the keys in it. */
  open(): void;
  /** Reads the folder again, as after a reconnect. */
  refresh(): Promise<void>;
}

/**
 * The Shared files section of a project's home (#1182): the files in the
 * project's shared folder, a folder at a time, to open, show in the file
 * manager, rename, link in a page, delete to the trash with Undo, and add
 * to by dropping or pasting. It follows changes made outside Ariadne while
 * the home shows; the files count as seen while it is open in view.
 */
export function createSharedList(options: SharedListOptions): SharedList {
  return new SharedListView(options);
}

class SharedListView implements SharedList {
  readonly #options: SharedListOptions;
  readonly #dom: ListDom;
  readonly #list: VirtualList<SharedEntry>;
  readonly #lists: LatestAnswer;
  readonly #linkPanel: LinkPanel;
  #projectId: string | undefined;
  /** The folder listed, until the project or its folder changes. */
  #path: string | undefined;
  #listing: SharedListing | undefined;
  #picked: Picked = NOTHING_PICKED;
  #failed: string | undefined;
  #shown = false;
  #expanded = localStorage.getItem(OPEN_KEY) === 'true';
  readonly #watcher: FolderWatch;
  /** Files marked new since the list opened, kept once the host forgets them. */
  readonly #marked = new Set<string>();
  /** A rename is under way: a new listing waits for it. */
  #renaming = false;
  /** A folder just made, to name once a listing holds it. */
  #nameNext: string | undefined;
  #waiting: SharedListing | undefined;

  constructor(options: SharedListOptions) {
    this.#options = options;
    this.#dom = buildListDom(isMac() ? 'Cmd' : 'Ctrl');
    this.#lists = latestAnswer(() => this.#shown);
    this.#watcher = new FolderWatch(options.api);
    this.#linkPanel = createLinkPanel({
      ...options,
      projectId: () => this.#projectId ?? '',
      pages: () => options.pages(this.#projectId ?? ''),
    });
    this.#list = createVirtualList<SharedEntry>({
      container: this.#dom.rows,
      key: (entry) => entry.path,
      rowHeight: 32,
      spacer: () => document.createElement('li'),
      keep: () => [this.#picked.cursor],
      stamp: (entry) => rowStamp(this.#withMark(entry), this.#look(entry)),
      render: (entry, index) =>
        markPosition(
          drawRow(this.#withMark(entry), this.#look(entry)),
          index,
          this.#entries().length,
        ),
    });
    this.#listenToButtons();
    this.#listenToKeys();
    this.#listenToPointer();
    this.#listenToFiles();
    this.#listenToHost();
  }

  get element(): HTMLElement {
    return this.#dom.element;
  }

  show(project: Project): void {
    if (project.id !== this.#projectId) {
      this.#projectId = project.id;
      this.#reset();
      this.#marked.clear();
    }
    this.#shown = true;
    void this.#load();
  }

  hide(): void {
    this.#shown = false;
    this.#linkPanel.close(false);
    this.#lists.drop();
    this.#watcher.stop();
    this.#marked.clear();
  }

  open(): void {
    this.#setExpanded(true, false);
    this.#dom.element.scrollIntoView({ block: 'nearest' });
    void this.#load().then(() => this.#focusCursor());
  }

  refresh(): Promise<void> {
    // A host that started again watches nothing yet.
    this.#watcher.forget();
    return this.#load();
  }

  #entries(): readonly SharedEntry[] {
    return this.#listing?.entries ?? [];
  }

  #state(): SharedFolderState | undefined {
    const id = this.#projectId;
    return id === undefined ? undefined : this.#options.follower.get(id);
  }

  #look(entry: SharedEntry) {
    return {
      picked: this.#picked.paths.has(entry.path),
      cursor: this.#picked.cursor === entry.path,
    };
  }

  #withMark(entry: SharedEntry): SharedEntry {
    return entry.new || !this.#marked.has(entry.path)
      ? entry
      : { ...entry, new: true };
  }

  /** Back to the top of the folder, with nothing listed or picked. */
  #reset(): void {
    this.#path = undefined;
    this.#listing = undefined;
    this.#picked = NOTHING_PICKED;
    this.#nameNext = undefined;
    this.#watcher.stop();
    this.#linkPanel.close(false);
  }

  #setExpanded(open: boolean, load = true): void {
    this.#expanded = open;
    localStorage.setItem(OPEN_KEY, String(open));
    if (open && load) void this.#load();
    this.#draw();
  }

  /** Reads the folder shown; while it is open in view, its files are seen. */
  async #load(): Promise<void> {
    const shared = this.#state();
    const id = this.#projectId;
    if (!this.#shown || !id || shared?.state !== 'ready') {
      this.#draw();
      return;
    }
    // Watched while the home shows, so the count stays current when closed.
    this.#watcher.watch(id);
    if (!this.#expanded) {
      this.#draw();
      return;
    }
    const asked = this.#lists.ask();
    const path = this.#path;
    try {
      const answer = await this.#options.api.call('sharedFiles.list', {
        projectId: id,
        ...(path === undefined ? {} : { path }),
      });
      if (asked.stale()) return;
      this.#took(answer);
      await this.#markSeen();
    } catch (error) {
      if (asked.stale()) return;
      this.#failed = errorText(error);
      this.#listing = undefined;
      // A folder inside the shared folder that went: back to its top.
      if (path !== undefined && path !== shared.path) {
        this.#path = undefined;
        return this.#load();
      }
      this.#draw();
    }
  }

  /**
   * Tells the host the user saw the folder, while the list is open in view
   * and something in it (as `shared` counts, when given) is new.
   */
  async #markSeen(shared?: SharedFolderState): Promise<void> {
    const id = this.#projectId;
    if (id === undefined || !this.#shown || !this.#expanded) return;
    if (document.visibilityState !== 'visible') return;
    if (shared && !(shared.state === 'ready' && shared.newFiles > 0)) return;
    await this.#options.api.call('sharedFiles.seen', { projectId: id });
  }

  #took(answer: SharedListing): void {
    this.#failed = undefined;
    for (const entry of answer.entries)
      if (entry.new) this.#marked.add(entry.path);
    if (this.#renaming) {
      this.#waiting = answer;
      return;
    }
    this.#listing = answer;
    this.#path = answer.path;
    const named = answer.entries.find((each) => each.path === this.#nameNext);
    this.#picked = named
      ? pickOnly(named.path)
      : keepPicked(answer.entries, this.#picked);
    this.#draw();
    if (named) {
      this.#nameNext = undefined;
      this.#rename(named);
    }
  }

  #draw(): void {
    const dom = this.#dom;
    const shared = this.#state();
    dom.toggle.setAttribute('aria-expanded', String(this.#expanded));
    dom.body.hidden = !this.#expanded;
    dom.count.textContent = shared?.state === 'ready' ? filesText(shared) : '';
    if (!this.#expanded) return;
    const listing = this.#listing;
    const ready = shared?.state === 'ready' && listing !== undefined;
    const text = statusText(shared, listing, this.#failed);
    // Its buttons are drawn once per state, so the keys stay on them.
    if (dom.status.dataset['text'] !== text) {
      dom.status.dataset['text'] = text;
      dom.status.replaceChildren(
        text,
        ...stateButtons(this.#projectId, shared, this.#options),
      );
    }
    dom.status.hidden = text === '';
    for (const part of [dom.actions, dom.up, dom.trail, dom.dropHint])
      part.hidden = !ready;
    const steps = listing ? crumbs(listing.root, listing.path) : [];
    drawTrail(dom.trail, steps, (path) => this.#go(path));
    dom.up.disabled = steps.length < 2;
    const chosen = pickedEntries(this.#entries(), this.#picked);
    dom.rename.disabled = chosen.length !== 1;
    dom.link.disabled = chosen.length !== 1 || chosen[0]?.kind !== 'file';
    dom.remove.disabled = chosen.length === 0;
    dom.rows.hidden = !ready || this.#entries().length === 0;
    // Rows whose stamp is the same stay, with the keys or a name field.
    this.#list.update(ready ? this.#entries() : []);
  }

  /** Moves the keys to `next`, picking it (or the range to it). */
  #moveTo(next: string | undefined, extend: boolean): void {
    if (next === undefined) return;
    this.#picked = extend
      ? pickRange(this.#entries(), this.#picked, next)
      : pickOnly(next);
    this.#draw();
    this.#list.reveal(next)?.focus();
  }

  /** Puts the keys on the row under them, or the first, or the head. */
  #focusCursor(): void {
    const target = this.#picked.cursor ?? this.#entries()[0]?.path;
    if (target === undefined) {
      this.#dom.toggle.focus();
      return;
    }
    if (this.#picked.cursor === undefined) this.#picked = pickOnly(target);
    this.#draw();
    this.#list.reveal(target)?.focus();
  }

  #go(folder: string, cursor?: string): void {
    this.#linkPanel.close(false);
    this.#path = folder;
    this.#picked = cursor === undefined ? NOTHING_PICKED : pickOnly(cursor);
    void this.#load().then(() => this.#focusCursor());
  }

  #goUp(): void {
    const listing = this.#listing;
    if (!listing) return;
    const up = parentOf(listing.root, listing.path);
    if (up !== undefined) this.#go(up, listing.path);
  }

  #open(entry: SharedEntry | undefined): void {
    if (!entry) return;
    if (entry.kind === 'folder') this.#go(entry.path);
    else this.#openFile(entry.path, false);
  }

  #openFile(path: string, show: boolean): void {
    this.#options.api
      .openProjectFile({ path, show })
      .catch(this.#options.onError);
  }

  /** **Show in folder**: the picked row, or the folder shown. */
  #reveal(): void {
    const [entry] = pickedEntries(this.#entries(), this.#picked);
    const path = entry?.path ?? this.#listing?.path;
    if (path !== undefined) this.#openFile(path, true);
  }

  /** Puts a name field over a row: the picked one, or `target`. */
  #rename(target?: SharedEntry): void {
    const [only] = pickedEntries(this.#entries(), this.#picked);
    const entry = target ?? only;
    const id = this.#projectId;
    const row = entry && this.#list.reveal(entry.path);
    if (!entry || !row || id === undefined) return;
    this.#renaming = true;
    renameField(row, entry.name, (name) => {
      this.#renaming = false;
      const waiting = this.#waiting;
      this.#waiting = undefined;
      if (waiting) this.#took(waiting);
      if (name === undefined) {
        this.#list.reveal(entry.path)?.focus();
        return;
      }
      this.#options.api
        .call('sharedFiles.rename', { projectId: id, path: entry.path, name })
        .then(({ path }) => {
          this.#picked = pickOnly(path);
          return this.#load();
        })
        .catch(this.#options.onError)
        .finally(() => this.#focusCursor());
    });
  }

  /** **Link in page…** for the picked file: a panel under the bar. */
  #link(): void {
    const [entry, more] = pickedEntries(this.#entries(), this.#picked);
    if (entry?.kind === 'file' && !more)
      this.#linkPanel.open(entry.path, entry.name, this.#dom.bar);
  }

  /** **New folder**, then its name in a field to type over. */
  #newFolder(): void {
    const id = this.#projectId;
    const parent = this.#listing?.path;
    if (id === undefined || parent === undefined) return;
    this.#options.api
      .call('sharedFiles.newFolder', {
        projectId: id,
        parent,
        name: 'New folder',
      })
      .then(({ path }) => {
        this.#nameNext = path;
        return this.#load();
      })
      .catch(this.#options.onError);
  }

  /** **Delete**: hides the picked rows, with Undo, then the system trash. */
  #delete(): void {
    const id = this.#projectId;
    const all = this.#entries();
    const chosen = pickedEntries(all, this.#picked);
    if (id === undefined || chosen.length === 0) return;
    // The keys go to the row after the last one deleted, or before the first.
    const next = [
      rowAfter(all, chosen.at(-1)?.path, 1),
      rowAfter(all, chosen[0]?.path, -1),
    ].find((path) => path !== undefined && !this.#picked.paths.has(path));
    /** The keys on `path` once the list is read again. */
    const settle = async (path: string | undefined) => {
      this.#picked = path === undefined ? NOTHING_PICKED : pickOnly(path);
      await this.#load();
      this.#focusCursor();
    };
    deleteShared({
      ...this.#options,
      projectId: id,
      chosen,
      deleted: () => settle(next),
      undone: settle,
    });
  }

  #act(key: ListKey): void {
    const all = this.#entries();
    const picked = this.#picked;
    switch (key.kind) {
      case 'move':
        return this.#moveTo(rowAfter(all, picked.cursor, key.step), key.extend);
      case 'toggle':
        if (picked.cursor !== undefined)
          this.#picked = togglePick(picked, picked.cursor);
        return this.#draw();
      case 'all':
        this.#picked = pickAll(all, picked);
        return this.#draw();
      case 'open':
        return this.#open(all.find((entry) => entry.path === picked.cursor));
      case 'reveal':
        return this.#reveal();
      case 'up':
        return this.#goUp();
      case 'rename':
        return this.#rename();
      case 'delete':
        return this.#delete();
      case 'newFolder':
        return this.#newFolder();
    }
  }

  #listenToButtons(): void {
    const dom = this.#dom;
    dom.toggle.addEventListener('click', () =>
      this.#setExpanded(!this.#expanded),
    );
    dom.up.addEventListener('click', () => this.#goUp());
    dom.newFolder.addEventListener('click', () => this.#newFolder());
    dom.reveal.addEventListener('click', () => this.#reveal());
    dom.rename.addEventListener('click', () => this.#rename());
    dom.remove.addEventListener('click', () => this.#delete());
    dom.link.addEventListener('click', () => this.#link());
  }

  #listenToKeys(): void {
    const { body, rows } = this.#dom;
    body.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement;
      // A name field keeps its keys.
      if (event.defaultPrevented || !this.#listing || target.closest('input'))
        return;
      const key = listKey({
        key: event.key,
        mod: isMac() ? event.metaKey : event.ctrlKey,
        shift: event.shiftKey,
        alt: event.altKey,
      });
      // Outside the rows, only New folder works: buttons keep their keys.
      if (!key || (!rows.contains(target) && key.kind !== 'newFolder')) return;
      event.preventDefault();
      this.#act(key);
    });
  }

  #rowOf(event: MouseEvent): SharedEntry | undefined {
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '.shared-row',
    );
    const at = row?.dataset['path'];
    return this.#entries().find((entry) => entry.path === at);
  }

  #listenToPointer(): void {
    const { rows } = this.#dom;
    rows.addEventListener('click', (event) => {
      const entry = this.#rowOf(event);
      if (!entry || (event.target as HTMLElement).closest('input')) return;
      const mod = isMac() ? event.metaKey : event.ctrlKey;
      if (event.shiftKey)
        this.#picked = pickRange(this.#entries(), this.#picked, entry.path);
      else if (mod) this.#picked = togglePick(this.#picked, entry.path);
      else this.#picked = pickOnly(entry.path);
      this.#draw();
      this.#list.reveal(entry.path)?.focus();
    });
    rows.addEventListener('dblclick', (event) =>
      this.#open(this.#rowOf(event)),
    );
  }

  /** Files from the computer: dropped anywhere on the open list, or pasted. */
  #listenToFiles(): void {
    const { api, showNotice, onError } = this.#options;
    listenForFiles(this.#dom.body, {
      api,
      target: () => {
        const id = this.#projectId;
        const folder = this.#listing?.path;
        return id === undefined || folder === undefined
          ? undefined
          : { projectId: id, folder };
      },
      done: (text, added) => {
        if (text) showNotice(text);
        const [first] = added;
        if (first !== undefined) this.#picked = pickOnly(first);
        void this.#load();
      },
      onError,
    });
  }

  /** Changes to the folder, from Ariadne or outside it, and to which folder it is. */
  #listenToHost(): void {
    const { api, follower, onError } = this.#options;
    // A window closing or loading again lets its watch go.
    window.addEventListener('pagehide', () => this.#watcher.stop());
    // The home lives as long as the window, and its list with it.
    api.onHostEvent((event) => {
      if (event.event !== 'sharedFiles.changed') return;
      if (event.data.projectId !== this.#projectId) return;
      if (event.data.error !== undefined) onError(new Error(event.data.error));
      void this.#load();
    });
    follower.onChange((changed) => {
      if (changed.projectId !== this.#projectId) return;
      // Another folder, or none: start again at its top.
      const root = this.#listing?.root;
      if (
        changed.state !== 'ready' ||
        (root !== undefined && root !== changed.path)
      )
        this.#reset();
      if (!this.#listing) void this.#load();
      else this.#draw();
      // New files in a folder below the one shown.
      this.#markSeen(changed).catch(() => {});
    });
  }
}
