import type { TasksContext } from '../tasks/tasks-context.ts';
import { deleteButton } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SavedViews } from './saved-views.ts';

export interface ViewTabs {
  readonly element: HTMLElement;
  /** Shows the project's views and the one shown, if anything changed. */
  render(): void;
  /** Closes the name field without saving. */
  close(): void;
}

/** What the name field is for: a new view, or renaming one. */
type Naming = { kind: 'new' } | { kind: 'rename'; id: string };

const OWN_TAB = 'All tasks';

/**
 * The tabs above the tasks: the view's own settings, then each saved view
 * of the project shown. One click shows a view. The view shown can be
 * saved again, reverted, renamed or deleted, and what shows can be saved as
 * a new view.
 */
export function createViewTabs(
  context: TasksContext,
  views: SavedViews,
): ViewTabs {
  const element = el('div', { className: 'saved-views' });
  const tabs = el('div', { className: 'saved-view-tabs' });
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Saved views');
  const actions = el('div', { className: 'saved-view-actions' });
  const form = createNameForm(submit, close);
  element.append(tabs, actions, form.element);
  /** What was drawn last; nothing is rebuilt while it stays the same. */
  let drawn = '';
  let naming: Naming | undefined;

  moveWithArrows(tabs);

  /** Shows a tab's view, and keeps the focus on that tab. */
  function choose(id: string | undefined): void {
    if (id === context.savedView) return;
    views.show(id);
    context.render();
    context.focusKey(`view:${id ?? 'own'}`);
  }

  const tab = (id: string | undefined, name: string) =>
    tabButton({
      id,
      name,
      selected: id === context.savedView,
      edited: id !== undefined && views.edited(id),
      choose,
    });

  /** Buttons for the view shown: save or drop changes, rename, delete. */
  function actionButtons(): HTMLElement[] {
    const id = context.savedView;
    const view = views.inScope().find((v) => v.id === id);
    const add = button('Save view', () => open({ kind: 'new' }), {
      className: 'quiet small',
    });
    add.dataset.focusKey = 'view:new';
    if (!view) return [add];
    const quiet = { className: 'quiet small' };
    const edited = views.edited(view.id)
      ? [
          button('Save changes', () => context.run(saveChanges()), quiet),
          button('Revert', revert, quiet),
        ]
      : [];
    const rename = button(
      'Rename',
      () => open({ kind: 'rename', id: view.id }),
      quiet,
    );
    rename.setAttribute('aria-label', `Rename ${view.name}`);
    rename.dataset.focusKey = 'view:rename';
    const removeButton = deleteButton(view.name, () =>
      context.run(remove(view.id)),
    );
    removeButton.dataset.focusKey = 'view:delete';
    return [...edited, rename, removeButton, add];
  }

  /** Says what happened, draws it, and keeps the focus on the shown tab. */
  function done(text: string): void {
    context.announce(text);
    context.render();
    context.focusKey(`view:${context.savedView ?? 'own'}`);
  }

  async function saveChanges(): Promise<void> {
    await views.saveChanges();
    done('Changes saved into the view.');
  }

  function revert(): void {
    views.revert();
    done('Changes reverted.');
  }

  async function remove(id: string): Promise<void> {
    await views.remove(id);
    done('View deleted.');
  }

  function open(next: Naming): void {
    naming = next;
    const view = views.inScope().find((v) => 'id' in next && v.id === next.id);
    form.open(view?.name ?? '', next.kind === 'new' ? 'Save view' : 'Rename');
    render();
  }

  function close(): void {
    if (!naming) return;
    const was = naming.kind === 'new' ? 'view:new' : 'view:rename';
    naming = undefined;
    form.close();
    render();
    context.focusKey(was);
  }

  async function submit(name: string): Promise<void> {
    const task = naming;
    if (!task) return;
    const saved =
      task.kind === 'new'
        ? await views.saveNew(name)
        : await views.rename(task.id, name);
    // Typing elsewhere meanwhile opened another name: leave that one.
    if (naming !== task) return;
    naming = undefined;
    form.close();
    done(task.kind === 'new' ? `Saved view ${saved.name}.` : 'View renamed.');
  }

  function render(): void {
    const inScope = views.inScope();
    const signature = JSON.stringify([
      inScope.map((view) => [view.id, view.name]),
      context.savedView,
      context.savedView !== undefined && views.edited(context.savedView),
      naming,
    ]);
    if (signature === drawn) return;
    drawn = signature;
    tabs.replaceChildren(
      tab(undefined, OWN_TAB),
      ...inScope.map((view) => tab(view.id, view.name)),
    );
    actions.hidden = naming !== undefined;
    actions.replaceChildren(...(naming ? [] : actionButtons()));
  }

  return { element, render, close };
}

/** Left, Right, Home and End move between the tabs and show each. */
function moveWithArrows(tabs: HTMLElement): void {
  tabs.addEventListener('keydown', (event) => {
    const all = [...tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = all.indexOf(event.target as HTMLButtonElement);
    if (at === -1) return;
    const next = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all[(next + all.length) % all.length]?.click();
  });
}

/** One tab: a saved view, or the own settings when `id` is undefined. */
function tabButton({
  id,
  name,
  selected,
  edited,
  choose,
}: {
  id: string | undefined;
  name: string;
  selected: boolean;
  edited: boolean;
  choose: (id: string | undefined) => void;
}): HTMLButtonElement {
  const item = button(name, () => choose(id), { className: 'saved-view' });
  item.setAttribute('role', 'tab');
  item.setAttribute('aria-selected', String(selected));
  item.tabIndex = selected ? 0 : -1;
  item.dataset.focusKey = `view:${id ?? 'own'}`;
  if (selected && edited) {
    // No aria-label: the tab is named by what it shows, the name and the
    // badge, with a comma only screen readers get between them. Chromium puts
    // a space between flex items, so the name is "Bugs , Edited"; it is read
    // the same as "Bugs, Edited".
    item.append(
      el('span', { className: 'visually-hidden' }, ','),
      el('span', { className: 'saved-view-edited' }, 'Edited'),
    );
  }
  return item;
}

/**
 * The field that names a view: Enter or Save sends it, Escape or Cancel
 * closes it, and a refused name says why beside it.
 */
function createNameForm(
  submit: (name: string) => Promise<void>,
  cancel: () => void,
) {
  const element = el('div', { className: 'saved-view-name' });
  element.hidden = true;
  const field = el('input', { placeholder: 'View name', maxLength: 60 });
  field.setAttribute('aria-label', 'View name');
  const problem = el('p', { className: 'saved-view-problem' });
  problem.setAttribute('role', 'alert');
  let sending = false;
  const send = () => {
    const name = field.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      problem.textContent = 'Give the view a name.';
      return;
    }
    if (sending) return;
    sending = true;
    problem.textContent = '';
    submit(name)
      .catch((error: unknown) => {
        problem.textContent = errorText(error);
        field.focus();
      })
      .finally(() => {
        sending = false;
      });
  };
  const save = button('Save', send, { className: 'small primary' });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      send();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  });
  element.append(
    field,
    save,
    button('Cancel', cancel, { className: 'quiet small' }),
    problem,
  );
  return {
    element,
    open(name: string, action: string) {
      field.value = name;
      save.textContent = action;
      problem.textContent = '';
      element.hidden = false;
      field.focus();
      field.select();
    },
    close() {
      element.hidden = true;
      problem.textContent = '';
    },
  };
}
