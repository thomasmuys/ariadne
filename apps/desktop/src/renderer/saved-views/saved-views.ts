import type { SavedView, SavedViewSettings } from '@ariadne/contracts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import {
  readSettings,
  sameSettings,
  scopeKey,
  settingsOf,
  storedSettings,
  storedShownViews,
  storeSettings,
  storeShownViews,
  viewsIn,
  type ViewSettings,
} from './view-settings.ts';
import { latestAnswer, type LatestAnswer } from '../latest-answer.ts';

/**
 * The saved views of the task view, and which one shows. None of these
 * draw; the caller draws after a change.
 */
export interface SavedViews {
  /** The views of the project shown, in their order. */
  inScope(): SavedView[];
  /** True when the view shows changes not saved into it yet. */
  edited(id: string): boolean;
  /** Fetches the views, and shows the project's saved view once known. */
  load(): Promise<void>;
  /** Shows the saved view the project showed last, or its own settings. */
  projectChanged(): void;
  /** Keeps the settings the user just changed (see `TasksContext.remember`). */
  remember(): void;
  /** Shows a saved view, with its unsaved changes; undefined: the own settings. */
  show(id: string | undefined): void;
  /** Saves what shows as a new view of the project shown, and shows it. */
  saveNew(name: string): Promise<SavedView>;
  /** Saves the changes into the saved view shown. */
  saveChanges(): Promise<void>;
  /** Drops the changes to the saved view shown. */
  revert(): void;
  rename(id: string, name: string): Promise<SavedView>;
  remove(id: string): Promise<void>;
}

/**
 * Saved views over the host's `savedViews.*` methods. A view shows its saved
 * settings plus any changes made since (kept until saved, reverted or the
 * app quits). The view's own settings, shown when no saved view is, stay in
 * storage as before. Each project remembers the saved view it showed.
 */
export function createSavedViews(context: TasksContext): SavedViews {
  const { api, storage } = context;
  const state: State = {
    views: [],
    loaded: false,
    lists: latestAnswer(),
    dropped: false,
    changing: 0,
    lastChange: 0,
    settledScope: undefined,
    drafts: new Map(),
    shown: storedShownViews(storage),
  };
  const { drafts } = state;
  const find = (id: string | undefined) =>
    state.views.find((view) => view.id === id);
  const show = (id: string | undefined) => showView(context, state, id);

  async function load(): Promise<void> {
    const asked = state.lists.ask();
    const listed = await api.call('savedViews.list');
    if (asked.stale()) {
      // A change of ours went out after this list was asked for; the list
      // may also hold another window's change, so ask again once ours land.
      if (asked.order < state.lastChange) {
        if (state.changing > 0) state.dropped = true;
        else reload();
      }
      return;
    }
    const before = find(context.savedView)?.settings;
    state.views = listed;
    state.loaded = true;
    for (const id of drafts.keys()) if (!find(id)) drafts.delete(id);
    settle(context, state, before);
  }

  /**
   * Sends a change; lists asked for before it may not have it. A list it
   * dropped (another window's change) is asked for again once it settles.
   */
  async function change<T>(work: Promise<T>): Promise<T> {
    state.lists.drop();
    state.lastChange = state.lists.last().order;
    state.changing += 1;
    try {
      return await work;
    } finally {
      state.changing -= 1;
      if (state.dropped && state.changing === 0) {
        state.dropped = false;
        reload();
      }
    }
  }

  function reload(): void {
    context.run(load().then(() => context.render()));
  }

  return {
    inScope: () => viewsIn(state.views, context.project),
    edited(id) {
      const draft = drafts.get(id);
      const view = find(id);
      return (
        draft !== undefined &&
        view !== undefined &&
        !sameSettings(draft, readSettings(view.settings))
      );
    },
    load,
    projectChanged() {
      state.settledScope = undefined;
      // Until the views load, the project shows the view's own settings.
      if (!state.loaded) context.savedView = undefined;
      settle(context, state);
    },
    remember() {
      const id = context.savedView;
      if (id === undefined) storeSettings(storage, current(context));
      else drafts.set(id, current(context));
    },
    show,
    async saveNew(name) {
      const from = context.savedView;
      const created = await change(
        api.call('savedViews.create', {
          projectId: context.project ?? null,
          name,
          settings: settingsOf(current(context)),
        }),
      );
      state.views = [...state.views, created];
      // The changes went into the new view.
      if (from !== undefined) drafts.delete(from);
      if (created.projectId === (context.project ?? null)) show(created.id);
      return created;
    },
    async saveChanges() {
      const id = context.savedView;
      if (id === undefined) return;
      const sent = current(context);
      const saved = await change(
        api.call('savedViews.update', { id, settings: settingsOf(sent) }),
      );
      replaceView(state, saved);
      // Changes made while it was on its way stay unsaved.
      const draft = drafts.get(id);
      if (draft && sameSettings(draft, readSettings(saved.settings))) {
        drafts.delete(id);
      }
    },
    revert() {
      const view = find(context.savedView);
      if (!view) return;
      drafts.delete(view.id);
      apply(context, readSettings(view.settings));
    },
    async rename(id, name) {
      const renamed = await change(api.call('savedViews.update', { id, name }));
      replaceView(state, renamed);
      return renamed;
    },
    async remove(id) {
      await change(api.call('savedViews.delete', { id }));
      state.views = state.views.filter((view) => view.id !== id);
      drafts.delete(id);
      if (context.savedView === id) show(undefined);
    },
  };
}

/** What `createSavedViews` keeps between calls. */
interface State {
  views: SavedView[];
  loaded: boolean;
  /** Lists asked for; a change drops them, so only the latest list lands. */
  lists: LatestAnswer;
  /** A list was dropped for a change made meanwhile; ask again after it. */
  dropped: boolean;
  /** Changes sent and not answered yet. */
  changing: number;
  /** The `lists` order of the latest change sent. */
  lastChange: number;
  /** The project whose saved view was put in place, by `scopeKey`. */
  settledScope: string | undefined;
  /** Changes not saved into their view yet, by view id. */
  drafts: Map<string, ViewSettings>;
  /** The saved view each project shows, by `scopeKey`. */
  shown: Map<string, string>;
}

const current = (context: TasksContext): ViewSettings => ({
  layout: context.layout,
  filters: context.filters,
  table: context.table,
});

function apply(context: TasksContext, settings: ViewSettings): void {
  // A copy, so later changes never reach a kept draft.
  const copy = readSettings(settingsOf(settings));
  context.layout = copy.layout;
  context.filters = copy.filters;
  context.table = copy.table;
  // Pinned tasks belong to the filters left behind.
  context.pinned.clear();
}

/** Shows a saved view with its unsaved changes, or the own settings. */
function showView(
  context: TasksContext,
  state: State,
  id: string | undefined,
): void {
  const view = state.views.find((v) => v.id === id);
  context.savedView = view?.id;
  const scope = scopeKey(context.project);
  if (view) state.shown.set(scope, view.id);
  else state.shown.delete(scope);
  storeShownViews(context.storage, state.shown);
  apply(
    context,
    view
      ? (state.drafts.get(view.id) ?? readSettings(view.settings))
      : storedSettings(context.storage),
  );
}

/**
 * After a list or a project change: shows the project's saved view the
 * first time and leaves a deleted one. When another window saved new
 * settings into the view shown (`before` were the old ones), what shows
 * stays and counts as unsaved changes, so nothing moves under the user and
 * Revert takes the new settings.
 */
function settle(
  context: TasksContext,
  state: State,
  before?: SavedViewSettings,
): void {
  if (!state.loaded) return;
  forgetGone(context, state);
  const scope = scopeKey(context.project);
  const inScope = viewsIn(state.views, context.project);
  if (state.settledScope !== scope) {
    state.settledScope = scope;
    const wanted = state.shown.get(scope);
    showView(context, state, inScope.find((view) => view.id === wanted)?.id);
    return;
  }
  const id = context.savedView;
  if (id === undefined) return;
  const view = inScope.find((v) => v.id === id);
  if (!view) {
    showView(context, state, undefined);
    context.announce('The saved view was deleted.');
    return;
  }
  const changedElsewhere =
    before !== undefined &&
    !sameSettings(readSettings(before), readSettings(view.settings));
  if (changedElsewhere && !state.drafts.has(id)) {
    state.drafts.set(id, current(context));
  }
}

/** Forgets the shown view of projects whose view is gone. */
function forgetGone(context: TasksContext, state: State): void {
  const ids = new Set(state.views.map((view) => view.id));
  let gone = false;
  for (const [scope, id] of state.shown) {
    if (!ids.has(id)) {
      state.shown.delete(scope);
      gone = true;
    }
  }
  if (gone) storeShownViews(context.storage, state.shown);
}

function replaceView(state: State, changed: SavedView): void {
  state.views = state.views.map((view) =>
    view.id === changed.id ? changed : view,
  );
}
