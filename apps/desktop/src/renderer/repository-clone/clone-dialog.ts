import type { Project, RepositoryClone } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { createCloneForm } from './clone-form.ts';
import {
  amountText,
  fixFor,
  fixLabel,
  phaseName,
  phaseText,
  statusText,
} from './clone-text.ts';
import type { CloneFollower } from './follow-clones.ts';

export interface CloneDialogOptions {
  api: Pick<AriadneBridge, 'call' | 'pickFolders' | 'openFolder'>;
  clones: CloneFollower;
  project: Pick<Project, 'id' | 'name'>;
  /** Gets the keyboard back when the dialog closes. */
  opener: HTMLElement | null;
  /** What to start with: an address and folder from a clone that failed. */
  retry?: { address: string; folder: string } | undefined;
  /** Opens the folder picker at once: the fix for a folder that failed. */
  pickFirst?: boolean | undefined;
  /** **Sign in as …**: Settings › Identities. */
  openIdentities(): void;
  onError(error: unknown): void;
  /** Runs once it closed. */
  onClose?(): void;
}

/** One step of the dialog: its title, body, actions, and what gets the keyboard. */
interface Step {
  title: string;
  body: Node[];
  actions: HTMLElement[];
  focus: HTMLElement;
}

/**
 * **Add repository…** (#1199): the address and the folder, then the
 * clone's progress per phase with **Cancel clone**, and how it ended with
 * its fix. Closing it while it clones leaves the clone working; Settings ›
 * Projects shows it. Opens with the keyboard in the address.
 */
export function openCloneDialog(options: CloneDialogOptions): {
  close(): void;
  /** The clone it shows the progress of, if any. */
  following(): string | undefined;
} {
  const { clones, project, opener } = options;
  let open = true;
  let following: string | undefined;
  let shownState: RepositoryClone['state'] | undefined;
  const title = el('h2', { className: 'dialog-title', id: 'clone-title' });
  const body = el('div', { className: 'clone-dialog-body' });
  const actions = el('div', { className: 'dialog-actions' });
  const backdrop = modalDialog(title.id, title, body, actions);
  backdrop.firstElementChild?.classList.add('clone-dialog');
  const progress = createProgress();
  const form = createCloneForm({
    ...options,
    isOpen: () => open,
    start: async (address, folder) => {
      const clone = await clones.start(project.id, address, folder);
      if (open) follow(clone.id);
    },
  });

  function show(step: Step): void {
    title.textContent = step.title;
    body.replaceChildren(...step.body);
    actions.replaceChildren(...step.actions);
    step.focus.focus();
  }

  function showForm(): void {
    following = undefined;
    show({
      title: `Add repository to ${project.name}`,
      body: form.fields,
      actions: [button('Cancel', close), form.cloneButton],
      focus: form.address,
    });
    form.refresh();
  }

  function follow(id: string): void {
    following = id;
    shownState = undefined;
    drawClone();
  }

  /** Draws the followed clone: in place while it works, anew when it ends. */
  function drawClone(): void {
    const clone = clones.list().find((each) => each.id === following);
    if (!clone) return;
    if (clone.state === 'cloning' && shownState === 'cloning') {
      progress.update(clone);
      return;
    }
    shownState = clone.state;
    if (clone.state === 'cancelled') showForm();
    else show(stepFor(clone));
  }

  function stepFor(clone: RepositoryClone): Step {
    switch (clone.state) {
      case 'cloning':
        return progress.step(clone, () => void cancel(clone.id), close);
      case 'done':
        return doneStep(clone, project, {
          openFolder: () => {
            options.api.openFolder(clone.folder).catch(options.onError);
          },
          close,
        });
      case 'failed':
      case 'cancelled':
        return failedStep(clone, () => fix(clone), close);
    }
  }

  async function cancel(id: string): Promise<void> {
    progress.cancelling(true);
    try {
      await clones.cancel(id);
    } catch (error) {
      options.onError(error);
    } finally {
      progress.cancelling(false);
    }
  }

  function fix(clone: RepositoryClone): void {
    const kind = fixFor(clone.problem?.kind ?? 'failed');
    if (kind === 'sign-in') {
      close();
      options.openIdentities();
      return;
    }
    clones.dismiss(clone.id).catch(options.onError);
    showForm();
    if (kind === 'pick-folder') void form.pickParent();
    else form.cloneButton.focus();
  }

  const stopFollowing = clones.onChange(() => {
    if (following !== undefined) drawClone();
  });

  function close(): void {
    if (!open) return;
    open = false;
    form.dispose();
    stopFollowing();
    setOthersInert(backdrop, false);
    backdrop.remove();
    focusBack(opener);
    options.onClose?.();
  }

  closesOnEscapeOrOutside(backdrop, close);
  document.body.append(backdrop);
  backdrop.hidden = false;
  setOthersInert(backdrop, true);
  showForm();
  if (options.pickFirst === true) void form.pickParent();
  return { close, following: () => following };
}

/** Escape, or a click outside the dialog, closes it. */
function closesOnEscapeOrOutside(backdrop: HTMLElement, close: () => void) {
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
}

/**
 * Gives the keyboard back to `opener`, or to the element with its id when a
 * redraw (the project's new folder) put a new one in its place.
 */
function focusBack(opener: HTMLElement | null): void {
  const back = opener?.isConnected
    ? opener
    : opener?.id
      ? document.getElementById(opener.id)
      : null;
  back?.focus();
}

/**
 * The clone at work: a bar, the step (read out when it changes) and how far
 * and fast, changed in place as progress comes, with **Cancel clone**.
 */
function createProgress() {
  const bar = el('progress', { max: 100 });
  const phaseLine = el('p', { className: 'clone-phase' });
  phaseLine.setAttribute('aria-live', 'polite');
  const detailLine = el('p', { className: 'hint clone-detail' });
  let cancelButton: HTMLButtonElement | undefined;

  function update(clone: RepositoryClone): void {
    if (clone.percent === null) bar.removeAttribute('value');
    else bar.value = clone.percent;
    bar.setAttribute('aria-label', `Cloning ${clone.name}`);
    bar.setAttribute('aria-valuetext', phaseText(clone));
    const phase = phaseName(clone.phase);
    // Only a new step is read out; the share moves too often for that.
    if (phaseLine.textContent !== phase) phaseLine.textContent = phase;
    detailLine.textContent = amountText(clone);
  }

  return {
    update,
    step(clone: RepositoryClone, cancel: () => void, close: () => void): Step {
      cancelButton = button('Cancel clone', cancel);
      const hide = button('Close', close, { className: 'primary' });
      update(clone);
      return {
        title: `Cloning ${clone.name}`,
        body: [
          el('p', {
            textContent: `Into ${clone.folder}, as ${clone.identityName}. Closing this leaves it cloning: Settings › Projects shows its progress.`,
          }),
          bar,
          phaseLine,
          detailLine,
        ],
        actions: [cancelButton, hide],
        focus: hide,
      };
    },
    /** Marks **Cancel clone** busy while the clone stops. */
    cancelling(busy: boolean): void {
      if (!cancelButton) return;
      cancelButton.disabled = busy;
      cancelButton.textContent = busy ? 'Cancelling…' : 'Cancel clone';
    },
  };
}

function doneStep(
  clone: RepositoryClone,
  project: Pick<Project, 'name'>,
  act: { openFolder(): void; close(): void },
): Step {
  const said = el('p', {
    textContent: `${statusText(clone)} It is linked to ${project.name} in ${clone.folder}.`,
  });
  said.setAttribute('role', 'status');
  const done = button('Done', act.close, { className: 'primary' });
  return {
    title: `Cloned ${clone.name}`,
    body: [
      said,
      ...(clone.warning === null
        ? []
        : [
            el('p', { className: 'clone-warning', textContent: clone.warning }),
          ]),
    ],
    actions: [button('Open folder', act.openFolder), done],
    focus: done,
  };
}

function failedStep(
  clone: RepositoryClone,
  fix: () => void,
  close: () => void,
): Step {
  const said = el('p', {
    className: 'clone-problem',
    textContent: statusText(clone),
  });
  said.setAttribute('role', 'alert');
  const kind = fixFor(clone.problem?.kind ?? 'failed');
  const closeButton = button('Close', close);
  if (kind === 'none') closeButton.className = 'primary';
  // A clone that ended without a project to link to has no fix here.
  const again =
    kind === 'none'
      ? undefined
      : button(fixLabel(kind, clone), fix, { className: 'primary' });
  return {
    title: `Couldn’t clone ${clone.name}`,
    body: [said],
    actions: again ? [closeButton, again] : [closeButton],
    focus: again ?? closeButton,
  };
}
