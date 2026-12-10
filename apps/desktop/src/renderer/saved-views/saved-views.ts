import type { SavedView } from '@ariadne/contracts';
import type { TasksContext } from '../tasks-context.ts';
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
    requested: 0,
    settledScope: undefined,
    drafts: new Map(),
    shown: storedShownViews(storage),
  };
  const { drafts } = state;
  const find = (id: string | undefined) =>
    state.views.find((view) => view.id === id);
  const show = (id: string | undefined) => showView(context, state, id);

  /** Sends a change; lists asked for before it may not have it. */
  function change<T>(work: Promise<T>): Promise<T> {
    state.requested += 1;
    return work;
  }

  function replace(changed: SavedView): void {
    state.views = state.views.map((view) =>
      view.id === changed.id ? changed : view,
    );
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
    async load() {
      const ticket = ++state.requested;
      const listed = await api.call('savedViews.list');
      if (ticket !== state.requested) return;
      state.views = listed;
      state.loaded = true;
      for (const id of drafts.keys()) if (!find(id)) drafts.delete(id);
      settle(context, state);
    },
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
      replace(saved);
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
      replace(renamed);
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
  /** Counts lists asked for and changes made: only the latest list lands. */
  requested: number;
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
 * first time, leaves a deleted one, and takes in settings saved in another
 * window unless this one has changes of its own.
 */
function settle(context: TasksContext, state: State): void {
  if (!state.loaded) return;
  const scope = scopeKey(context.project);
  const inScope = viewsIn(state.views, context.project);
  if (state.settledScope !== scope) {
    state.settledScope = scope;
    const wanted = state.shown.get(scope);
    showView(context, state, inScope.find((view) => view.id === wanted)?.id);
    return;
  }
  const id = context.savedView;
  if (id === undefined || state.drafts.has(id)) return;
  const view = inScope.find((v) => v.id === id);
  if (!view) {
    showView(context, state, undefined);
    context.announce('The saved view was deleted.');
    return;
  }
  const saved = readSettings(view.settings);
  if (!sameSettings(saved, current(context))) apply(context, saved);
}
