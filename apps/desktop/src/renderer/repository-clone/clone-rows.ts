import type { Project, RepositoryClone } from '@ariadne/contracts';
import { button, el, keepingFocus } from '../dom.ts';
import { fixFor, fixLabel, phaseText, statusText } from './clone-text.ts';
import type { CloneUi } from './clone-ui.ts';

/** **Add repository…** in the Folders group: the keyboard goes back there. */
const ADD_ID = 'project-settings-add-repository';

/** The clones Settings › Projects lists: those working or failed. */
const listedClones = (
  clones: readonly RepositoryClone[],
  projectId: string,
): RepositoryClone[] =>
  clones.filter(
    (clone) =>
      clone.projectId === projectId &&
      (clone.state === 'cloning' || clone.state === 'failed'),
  );

/** A quiet button at the end of a clone's row, found again by its `key`. */
function rowAction(
  row: HTMLElement,
  said: { label: string; name: string; key: string },
  run: () => void,
): HTMLButtonElement {
  const press = button(said.label, run);
  press.className = 'quiet small';
  press.setAttribute('aria-label', said.name);
  press.dataset['focusKey'] = said.key;
  row.append(press);
  return press;
}

/** Marks `press` busy while `work` runs; it can be pressed again if it fails. */
function busyWhile(
  press: HTMLButtonElement,
  busy: string,
  work: Promise<unknown>,
  onError: (error: unknown) => void,
): void {
  const idle = press.textContent;
  press.disabled = true;
  press.textContent = busy;
  work.catch((error: unknown) => {
    press.disabled = false;
    press.textContent = idle;
    onError(error);
  });
}

/**
 * The project's clones in its Folders group (#1199): one row each while it
 * works, with its progress and **Cancel**, and one for a clone that failed,
 * with its fix and **Dismiss**. Progress changes the row in place, so a
 * button under the pointer or the keys stays as it is; only a clone that
 * starts or ends redraws the list, keeping the keyboard where it was.
 */
export function createCloneRows({
  clones,
  onError,
  focusAfter,
}: {
  clones: CloneUi;
  onError: (error: unknown) => void;
  /** Takes the keyboard when the row it was on went: Add repository…. */
  focusAfter: () => void;
}): {
  /** The list for `project`, the same element each time for one project. */
  element(project: Project): HTMLElement;
  dispose(): void;
} {
  const list = el('ul', { className: 'project-clones' });
  list.setAttribute('aria-label', 'Repositories being cloned');
  let project: Project | undefined;
  /** The clones drawn, by id, with what changes in place. */
  let drawn = new Map<
    string,
    { state: string; update(c: RepositoryClone): void }
  >();

  function draw(): void {
    const shown = project
      ? listedClones(clones.follower.list(), project.id)
      : [];
    const same =
      shown.length === drawn.size &&
      shown.every((clone) => drawn.get(clone.id)?.state === clone.state);
    list.hidden = shown.length === 0;
    if (same) {
      for (const clone of shown) drawn.get(clone.id)?.update(clone);
      return;
    }
    const hadFocus = list.contains(document.activeElement);
    keepingFocus(list, () => {
      drawn = new Map();
      list.replaceChildren(
        ...shown.map((clone) => {
          const row = rowFor(clone);
          drawn.set(clone.id, { state: clone.state, update: row.update });
          return row.element;
        }),
      );
    });
    if (hadFocus && !list.contains(document.activeElement)) focusAfter();
  }

  function rowFor(clone: RepositoryClone): {
    element: HTMLLIElement;
    update(clone: RepositoryClone): void;
  } {
    const text = el('span', { className: 'clone-status' });
    const row = el('li', { className: 'clone-row' }, text);
    row.dataset['state'] = clone.state;
    const action = (
      label: string,
      name: string,
      key: string,
      run: () => void,
    ) => rowAction(row, { label, name, key: `${key}:${clone.id}` }, run);
    if (clone.state === 'cloning') {
      const bar = el('progress', { max: 100 });
      bar.setAttribute('aria-label', `Cloning ${clone.name}`);
      row.insertBefore(bar, text.nextSibling);
      const cancel = action(
        'Cancel',
        `Cancel the clone of ${clone.name}`,
        'cancel',
        () => {
          busyWhile(
            cancel,
            'Cancelling…',
            clones.follower.cancel(clone.id),
            onError,
          );
        },
      );
      const update = (now: RepositoryClone) => {
        text.textContent = statusText(now);
        if (now.percent === null) bar.removeAttribute('value');
        else bar.value = now.percent;
        bar.setAttribute('aria-valuetext', phaseText(now));
      };
      update(clone);
      return { element: row, update };
    }
    text.textContent = statusText(clone);
    const fix = fixFor(clone.problem?.kind ?? 'failed');
    if (fix !== 'none')
      action(
        fixLabel(fix, clone),
        `${fixLabel(fix, clone)}: ${clone.name}`,
        'fix',
        () => {
          if (project)
            clones.fix(project, clone, document.getElementById(ADD_ID));
        },
      );
    action(
      'Dismiss',
      `Dismiss the failed clone of ${clone.name}`,
      'dismiss',
      () => {
        clones.follower.dismiss(clone.id).catch(onError);
      },
    );
    return { element: row, update: () => {} };
  }

  const stop = clones.follower.onChange(draw);
  return {
    element(next) {
      if (project?.id !== next.id) drawn = new Map();
      project = next;
      draw();
      return list;
    },
    dispose: stop,
  };
}
