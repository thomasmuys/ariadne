import {
  FIRST_VIEW_NAME,
  readViewSettings,
  type DatabaseView,
  type DatabaseViewSettings,
  type DatabaseViewSnapshot,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { latestAnswer, latestAnswerPer } from '../../latest-answer.ts';
import type { ShowNotice } from '../../notice.ts';
import { forgetCalculations, readCalculations } from '../table/calculations.ts';

/*
 * A database's views (#997), and which one shows: the tabs above its rows.
 * Each view keeps its own filter, sorts and columns in the host; a change
 * shows at once and is sent on, laid over any older answer until the host
 * has it. Every window hears of every change with the whole list.
 */

export interface DatabaseViewsOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  storage: Storage;
  notify: ShowNotice;
  showError(error: unknown): void;
  /** The views, the one shown or its settings changed: draw again. */
  changed(): void;
  /**
   * Which view shows, when something else keeps it (a database block in
   * a page); without it, each database's last choice in this window.
   */
  shown?: ShownView | undefined;
  /** Stops following the host once it aborts (an embedded table gone). */
  signal?: AbortSignal | undefined;
}

/** Where the view shown is kept, read each time it is needed. */
export interface ShownView {
  read(): string | undefined;
  keep(id: string): void;
}

/** Which view each database showed last, by database id. */
const SHOWN_KEY = 'ariadne.databaseViewShown';
/** Most databases whose shown view is kept; the oldest go first. */
const MAX_REMEMBERED = 200;

function readShown(storage: Storage): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SHOWN_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    // Damaged storage: every database shows its first view.
    return {};
  }
}

function keepShown(storage: Storage, database: string, view: string): void {
  const all = readShown(storage);
  delete all[database];
  all[database] = view;
  const ids = Object.keys(all);
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_REMEMBERED))) {
    delete all[old];
  }
  try {
    storage.setItem(SHOWN_KEY, JSON.stringify(all));
  } catch (error) {
    // A full storage keeps the choice for this session only.
    console.warn('[databases] could not keep the view shown', error);
  }
}

/** A name for a new view that none of `views` has: Table 2, Table 3… */
function newViewName(views: readonly DatabaseView[]): string {
  const names = new Set(views.map((view) => view.name.toLocaleLowerCase()));
  for (let n = 2; ; n += 1) {
    const name = `${FIRST_VIEW_NAME} ${n}`;
    if (!names.has(name.toLocaleLowerCase())) return name;
  }
}

export class DatabaseViews {
  #options: DatabaseViewsOptions;
  #database: string | undefined;
  #views: DatabaseView[] = [];
  #shown: string | undefined;
  #loads = latestAnswer(() => this.#database !== undefined);
  /** Settings on their way to the host, by view, laid over any answer. */
  #pending = new Map<string, DatabaseViewSettings>();
  #saves = latestAnswerPer<string>(() => this.#database !== undefined);
  /** A view being deleted here, and the view to show after it. */
  #leaving: { id: string; next: string | undefined } | undefined;
  /** Databases whose old footer totals were looked at in this window. */
  #adopted = new Set<string>();

  constructor(options: DatabaseViewsOptions) {
    this.#options = options;
    const stop = options.api.onHostEvent((event) => {
      if (event.event !== 'databases.viewsChanged') return;
      if (event.data.databaseId !== this.#database) return;
      // Events come in order and hold every view: older loads give way.
      this.#loads.drop();
      this.#take(event.data.views);
    });
    options.signal?.addEventListener('abort', stop);
  }

  /** Follows database `id`'s views, or none. */
  show(id: string | undefined): void {
    if (id === this.#database) return;
    this.#database = id;
    this.#views = [];
    this.#shown = undefined;
    this.#pending.clear();
    this.#loads.drop();
    this.#saves.drop();
    if (id) void this.load();
  }

  /** Reads the views again: after the host came back. */
  async load(): Promise<void> {
    const databaseId = this.#database;
    if (!databaseId) return;
    const asked = this.#loads.ask();
    try {
      const views = await this.#options.api.call('databases.views', {
        databaseId,
      });
      if (asked.stale()) return;
      this.#take(views);
    } catch (error) {
      if (!asked.stale()) this.#options.showError(error);
    }
  }

  get loaded(): boolean {
    return this.#views.length > 0;
  }

  /** The views in order, settings on their way laid over. */
  list(): DatabaseView[] {
    return this.#views.map((view) => {
      const pending = this.#pending.get(view.id);
      return pending ? { ...view, settings: pending } : view;
    });
  }

  /** The view shown: the one chosen last, or the first. */
  current(): DatabaseView | undefined {
    const views = this.list();
    const shown = this.#options.shown?.read() ?? this.#shown;
    return views.find((view) => view.id === shown) ?? views[0];
  }

  /** Shows view `id`, and keeps the choice for the database. */
  choose(id: string): void {
    const database = this.#database;
    if (!database || !this.#views.some((view) => view.id === id)) return;
    const { shown } = this.#options;
    if (shown) shown.keep(id);
    else {
      this.#shown = id;
      keepShown(this.#options.storage, database, id);
    }
    this.#options.changed();
  }

  /** Changes the shown view's settings with `change`, at once. */
  change(change: (settings: DatabaseViewSettings) => DatabaseViewSettings) {
    const view = this.current();
    if (!view) return;
    const settings = change(view.settings);
    this.#save(view.id, settings);
  }

  /** Adds a view after the shown one and shows it; answers with it. */
  async create(): Promise<DatabaseView | undefined> {
    const databaseId = this.#database;
    if (!databaseId) return undefined;
    const view = await this.#options.api.call('databases.createView', {
      databaseId,
      name: newViewName(this.#views),
      ...(this.current() ? { after: this.current()?.id } : {}),
    });
    this.#took(view);
    this.choose(view.id);
    return view;
  }

  async rename(id: string, name: string): Promise<void> {
    const view = await this.#options.api.call('databases.updateView', {
      id,
      name,
    });
    this.#took(view);
  }

  /** Copies view `id` right after it and shows the copy. */
  async duplicate(id: string): Promise<void> {
    const copy = await this.#options.api.call('databases.duplicateView', {
      id,
    });
    this.#took(copy);
    this.choose(copy.id);
    this.#options.notify(`Duplicated as ${copy.name}.`);
  }

  /** Moves view `id` one place left or right. */
  async move(id: string, step: -1 | 1): Promise<void> {
    const at = this.#views.findIndex((view) => view.id === id);
    if (at < 0) return;
    const to = at + step;
    if (to < 0 || to >= this.#views.length) return;
    const databaseId = this.#database;
    const views = await this.#options.api.call('databases.moveView', {
      id,
      to,
    });
    if (this.#database !== databaseId) return;
    this.#loads.drop();
    this.#take(views);
  }

  /** Deletes view `id`, with Undo in the notice. */
  async remove(id: string): Promise<void> {
    const databaseId = this.#database;
    const shown = this.current()?.id === id;
    const others = this.#views.filter((view) => view.id !== id);
    const at = this.#views.findIndex((view) => view.id === id);
    // The neighbour that takes its place: the next, or the one before.
    const next = others[Math.min(at, others.length - 1)]?.id;
    this.#leaving = { id, next };
    let snapshot: DatabaseViewSnapshot;
    try {
      snapshot = await this.#options.api.call('databases.deleteView', { id });
    } finally {
      this.#leaving = undefined;
    }
    if (this.#database !== databaseId) return;
    this.#loads.drop();
    this.#views = this.#views.filter((view) => view.id !== id);
    if (shown && next) this.choose(next);
    this.#options.changed();
    const name = snapshot.view.name;
    this.#options.notify(`Deleted view ${name}.`, {
      label: 'Undo',
      name: `Undo, bring back view ${name}`,
      run: () => {
        this.#options.api
          .call('databases.restoreView', { snapshot })
          .then((view) => {
            this.#took(view);
            this.choose(view.id);
          })
          .catch((error: unknown) => this.#options.showError(error));
      },
    });
  }

  /** Lays the host's list over ours, keeping the view shown if it is there. */
  #take(views: DatabaseView[]): void {
    this.#views = views;
    const database = this.#database;
    this.#recallShown();
    for (const id of this.#pending.keys()) {
      if (!views.some((view) => view.id === id)) this.#pending.delete(id);
    }
    const gone =
      this.#shown !== undefined && !views.some((v) => v.id === this.#shown);
    const leaving = this.#leaving;
    if (gone && leaving && leaving.id === this.#shown) {
      // Deleted here: its neighbour takes its place, without a word.
      this.#shown = leaving.next;
    } else if (gone && views.length > 0) {
      this.#shown = views[0]?.id;
      this.#options.notify('The view shown was deleted elsewhere.');
    }
    if (database && views.length > 0 && !this.#adopted.has(database)) {
      this.#adopted.add(database);
      this.#adoptCalculations(database);
    }
    this.#options.changed();
  }

  /** The view this window showed last, kept here unless a block keeps it. */
  #recallShown(): void {
    const database = this.#database;
    if (this.#shown !== undefined || !database || this.#options.shown) return;
    this.#shown = readShown(this.#options.storage)[database];
  }

  /** Puts a view the host just answered with in place, or adds it. */
  #took(view: DatabaseView): void {
    if (view.databaseId !== this.#database) return;
    const at = this.#views.findIndex((v) => v.id === view.id);
    this.#views =
      at < 0
        ? [...this.#views, view]
        : this.#views.map((v) => (v.id === view.id ? view : v));
    this.#options.changed();
  }

  #save(id: string, settings: DatabaseViewSettings): void {
    this.#pending.set(id, settings);
    const asked = this.#saves.ask(id);
    this.#options.changed();
    this.#options.api
      .call('databases.updateView', { id, settings })
      .then((view) => {
        if (asked.stale()) return;
        this.#pending.delete(id);
        this.#took(view);
      })
      .catch((error: unknown) => {
        if (asked.stale()) return;
        this.#pending.delete(id);
        this.#options.changed();
        this.#options.showError(error);
      });
  }

  /**
   * Footer totals chosen before views kept them (#996) lived in this
   * window's storage: the first view takes them once, if it has none.
   */
  #adoptCalculations(databaseId: string): void {
    const { storage } = this.#options;
    const old = readCalculations(storage, databaseId);
    if (old.size === 0) return;
    forgetCalculations(storage, databaseId);
    const first = this.#views[0];
    if (!first || Object.keys(first.settings.calculations).length > 0) return;
    this.#save(
      first.id,
      readViewSettings({
        ...first.settings,
        calculations: Object.fromEntries(old),
      }),
    );
  }
}
