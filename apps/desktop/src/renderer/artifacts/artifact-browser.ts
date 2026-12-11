import {
  MAX_ARTIFACT_TITLE_CHARS,
  type ArtifactSummary,
} from '@ariadne/contracts';
import type { ChosenArtifact } from '@ariadne/editor';
import { deleteButton } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createEmptyState } from '../empty-state.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { nameInput } from '../name-input.ts';
import { runTime } from '../runs/run-time.ts';
import { latestAnswer } from '../latest-answer.ts';

export interface ArtifactBrowserOptions {
  /** Every artifact, most recently changed first. */
  artifacts(): ArtifactSummary[];
  /** False until the list has loaded, so it doesn't look empty meanwhile. */
  ready(): boolean;
  /** Shows one running, after the browser closed. */
  open(id: string): void;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface ArtifactBrowser {
  readonly element: HTMLElement;
  /** Lists every artifact to open, rename or delete. */
  browse(): void;
  /** Lists them to pick one to embed; undefined when the user cancels. */
  pick(): Promise<ChosenArtifact | undefined>;
  /** Draws the list again after artifacts changed, unless the user is in it. */
  refresh(): void;
}

/** The artifacts whose title holds `query`, in the order given. */
export function matchArtifacts(
  artifacts: ArtifactSummary[],
  query: string,
): ArtifactSummary[] {
  const wanted = query.trim().toLocaleLowerCase();
  return wanted
    ? artifacts.filter((a) => a.title.toLocaleLowerCase().includes(wanted))
    : artifacts;
}

const rowMeta = (artifact: ArtifactSummary) =>
  `Changed ${runTime(artifact.updatedAt)}${artifact.network ? ' · Can reach the web' : ''}`;

/** One row's parts, for `browse` and `pick`. */
interface RowScope {
  options: ArtifactBrowserOptions;
  /** Says what happened, or what went wrong, in the dialog. */
  tell(text: string, problem?: boolean): void;
  /** `tell` for an answer on its way: silent once the dialog was closed. */
  later(): (text: string, problem?: boolean) => void;
  choose(artifact: ArtifactSummary): void;
  openOne(id: string): void;
}

/**
 * Every artifact the chat made, in a modal dialog: to open, rename or
 * delete one (from the Assistant view), or to pick one to embed in a page (the
 * slash menu's Artifact). A field above the list finds one by its title.
 */
export function createArtifactBrowser(
  options: ArtifactBrowserOptions,
): ArtifactBrowser {
  const { element, title, intro, find, rows, empty, problem, status, cancel } =
    browserParts(() => close());

  let picking: ((chosen: ChosenArtifact | undefined) => void) | undefined;
  let opener: Element | null = null;
  /** What the rows show now. */
  const drawn = drawnState();
  /** Every open and close drops it, so late answers stay out of the next. */
  const sessions = latestAnswer();
  const scope: RowScope = {
    options,
    tell(text, isProblem = false) {
      problem.textContent = isProblem ? text : '';
      status.textContent = isProblem ? '' : text;
    },
    later() {
      const asked = sessions.last();
      return (text, isProblem) => {
        if (!asked.stale()) scope.tell(text, isProblem);
      };
    },
    choose(artifact) {
      const done = picking;
      picking = undefined;
      close();
      done?.({ id: artifact.id, title: artifact.title });
    },
    openOne(id) {
      close();
      options.open(id);
    },
  };
  const busy = holdRedraws(rows, () => draw());

  function draw(force = false): void {
    if (element.hidden || (!force && busy())) return;
    const all = options.artifacts();
    const shown = matchArtifacts(all, find.value);
    // New rows take the focus from the old, and leaving a row asks for a
    // redraw: draw only when something changed, or the two never stop.
    const changed = drawn.changed([Boolean(picking), options.ready(), shown]);
    if (!force && !changed) return;
    const focused = document.activeElement as HTMLElement | null;
    const key = rows.contains(focused) ? focused?.dataset.focusKey : undefined;
    rows.replaceChildren(
      ...shown.map((artifact) =>
        picking ? pickRow(scope, artifact) : browseRow(scope, artifact),
      ),
    );
    empty.say(emptyText(all.length, options.ready(), find.value));
    empty.show(shown.length === 0);
    // Nothing to find among none.
    find.hidden = all.length === 0;
    if (key)
      rows
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
        ?.focus();
    // A deleted artifact took the focus with it.
    if (!element.contains(document.activeElement))
      (find.hidden ? title : find).focus();
  }

  function show(picks: boolean): void {
    opener = document.activeElement;
    title.textContent = picks ? 'Insert an artifact' : 'Artifacts';
    intro.textContent = picks
      ? 'Pick one to embed in the page. It runs there, as in the chat.'
      : 'Calculators, charts and tools the chat made. Embed one in a page with /artifact.';
    cancel.textContent = picks ? 'Cancel' : 'Close';
    find.value = '';
    sessions.drop();
    scope.tell('');
    element.hidden = false;
    setOthersInert(element, true);
    draw(true);
    (find.hidden ? title : find).focus();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    sessions.drop();
    setOthersInert(element, false);
    // Cancelled: nothing was picked.
    const done = picking;
    picking = undefined;
    done?.(undefined);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }

  find.addEventListener('input', () => {
    draw(true);
    // Say when nothing matches, as the list does for sighted users.
    const none = matchArtifacts(options.artifacts(), find.value).length === 0;
    scope.tell(none && find.value.trim() ? 'No artifact matches.' : '');
  });
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || !picking) return;
    event.preventDefault();
    const [first] = matchArtifacts(options.artifacts(), find.value);
    if (first) scope.choose(first);
  });
  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element,
    browse: () => {
      close();
      show(false);
    },
    pick: () => {
      close();
      const chosen = new Promise<ChosenArtifact | undefined>((resolve) => {
        picking = resolve;
      });
      show(true);
      return chosen;
    },
    refresh: () => draw(),
  };
}

/** The dialog's parts, hidden: `onClose` runs for its Close button. */
function browserParts(onClose: () => void) {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'artifact-browser-title',
    tabIndex: -1,
  });
  const intro = el('p', { className: 'artifact-browser-intro' });
  const find = el('input', {
    type: 'search',
    className: 'field',
    placeholder: 'Find an artifact',
  });
  find.setAttribute('aria-label', 'Find an artifact by its title');
  const rows = el('ul', { className: 'artifact-browser-list' });
  rows.setAttribute('aria-labelledby', title.id);
  const empty = createEmptyState({ text: '', hidden: true });
  const problem = el('p', { className: 'artifact-browser-problem' });
  problem.setAttribute('role', 'alert');
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  const cancel = button('Close', onClose);
  const element = modalDialog(
    title.id,
    title,
    intro,
    find,
    rows,
    empty.element,
    problem,
    el('div', { className: 'dialog-actions' }, cancel),
    status,
  );
  element.firstElementChild?.classList.add('artifact-browser');
  return { element, title, intro, find, rows, empty, problem, status, cancel };
}

function emptyText(total: number, ready: boolean, query: string): string {
  if (!ready) return 'Loading artifacts…';
  if (total === 0)
    return 'No artifacts yet. Ask in Chat for a calculator, a chart or a small tool, and it is kept here.';
  return `No artifact’s title holds “${query.trim()}”.`;
}

/** One artifact to pick: its title and when it last changed. */
function pickRow(scope: RowScope, artifact: ArtifactSummary): HTMLLIElement {
  const pick = el(
    'button',
    { type: 'button', className: 'artifact-browser-pick' },
    el('span', {
      className: 'artifact-browser-name',
      textContent: artifact.title,
    }),
    el('span', {
      className: 'artifact-browser-meta',
      textContent: rowMeta(artifact),
    }),
  );
  pick.dataset.focusKey = `artifact:${artifact.id}:pick`;
  pick.addEventListener('click', () => scope.choose(artifact));
  return el('li', { className: 'artifact-browser-row' }, pick);
}

/** One artifact to manage: its title to rename, Open and Delete. */
function browseRow(scope: RowScope, artifact: ArtifactSummary): HTMLLIElement {
  const { options, tell } = scope;
  const name = nameInput(
    artifact.title,
    `Title of ${artifact.title}`,
    (typed) => {
      if (!typed.trim()) {
        name.value = artifact.title;
        tell('Give the artifact a title.', true);
        return;
      }
      const told = scope.later();
      options.rename(artifact.id, typed).then(
        () => told('Renamed.'),
        (error: unknown) => told(errorText(error), true),
      );
    },
    MAX_ARTIFACT_TITLE_CHARS,
  );
  name.className = 'field small artifact-browser-name';
  name.dataset.focusKey = `artifact:${artifact.id}:name`;
  const open = button('Open', () => scope.openOne(artifact.id), {
    className: 'quiet small',
  });
  open.setAttribute('aria-label', `Open ${artifact.title}`);
  open.dataset.focusKey = `artifact:${artifact.id}:open`;
  const remove = deleteButton(artifact.title, () => {
    const told = scope.later();
    options.remove(artifact.id).then(
      () => told(`${artifact.title} deleted.`),
      (error: unknown) => told(errorText(error), true),
    );
  });
  remove.classList.add('danger');
  remove.dataset.focusKey = `artifact:${artifact.id}:delete`;
  return el(
    'li',
    { className: 'artifact-browser-row' },
    el('div', { className: 'artifact-browser-row-head' }, name, open, remove),
    el('p', {
      className: 'artifact-browser-meta',
      textContent: rowMeta(artifact),
    }),
  );
}
