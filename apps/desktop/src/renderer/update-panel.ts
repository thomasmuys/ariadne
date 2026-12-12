import { sizeLabel } from '@ariadne/contracts';
import { paceLabel } from '../download-speed.ts';
import type { AriadneBridge } from '../ipc.ts';
import { fitNote, type UpdateFit } from '../update-fit.ts';
import { buildLabel, type UpdateState } from '../update-state.ts';
import { button, el } from './dom.ts';

type UpdateApi = Pick<
  AriadneBridge,
  'getUpdateState' | 'onUpdateState' | 'checkForUpdates' | 'updateNow'
>;

/** What the Settings button says while an update needs the user, if anything. */
function updateAttention(state: UpdateState): string | undefined {
  switch (state.status) {
    case 'available':
      return 'An update is available.';
    case 'ready':
      return 'An update is ready to install.';
    case 'error':
      return 'Checking for updates failed.';
    default:
      return undefined;
  }
}

/**
 * The update line in Settings: which build runs, whether a newer one is out,
 * and the one button that downloads, installs and restarts. Stays hidden in
 * builds that cannot update (dev runs). `onAttention` hears when an update
 * needs the user, so the closed Settings button can show it.
 */
export function createUpdatePanel(
  root: HTMLElement,
  api: UpdateApi,
  onAttention: (reason: string | undefined) => void = () => undefined,
): void {
  let state: UpdateState | undefined;
  let busy = false;
  let stale = false;
  /** A pointer button went down on the line and is not up yet. */
  let pressing = false;
  // A background check can change the line at any moment: never swap the
  // button the user is pressing, or the click is lost. Redraw after it.
  root.addEventListener('pointerdown', () => {
    pressing = true;
  });
  const released = () => {
    if (!pressing) return;
    pressing = false;
    if (stale) setTimeout(render);
  };
  document.addEventListener('pointerup', released);
  document.addEventListener('pointercancel', released);
  window.addEventListener('blur', released);

  const run = (action: () => Promise<void>) => {
    busy = true;
    render();
    void action()
      // The line itself says what went wrong.
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        render();
      });
  };

  /** A button for an update action; none works while one is running. */
  const actionButton = (label: string, onClick: () => void) =>
    button(label, onClick, { disabled: busy });

  const text = (content: string) => el('span', { textContent: content });

  /**
   * Update now, or Check again while the update does not fit: a click would
   * only be refused again.
   */
  const offerButton = (fit: UpdateFit, label: string) =>
    fit.space === 'short'
      ? actionButton('Check again', () => run(api.checkForUpdates))
      : actionButton(label, () => run(api.updateNow));

  /** The update's size and whether it fits, under the line. */
  const appendFit = (fit: UpdateFit) => {
    const note = fitNote(fit);
    if (!note) return;
    const line = el('p', { className: 'update-fit', textContent: note });
    root.append(line);
    if (fit.space !== 'short') return;
    line.dataset.space = 'short';
    // Focus stays on the line's button, now Check again: it reads the why.
    line.id = 'update-fit-note';
    root.querySelector('button')?.setAttribute('aria-describedby', line.id);
  };

  function render(): void {
    // Never redraw under the user's press; redraw once they let go.
    if (!busy && pressing) {
      stale = true;
      return;
    }
    stale = false;
    // Keyboard focus stays on the line's button when it changes.
    const hadFocus =
      document.activeElement instanceof HTMLButtonElement &&
      root.contains(document.activeElement);
    root.replaceChildren();
    if (!state) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    root.dataset.status = state.status;
    const current = buildLabel(state.current);
    switch (state.status) {
      case 'idle':
        root.append(
          text(
            state.checked ? `Up to date (${current}).` : `Ariadne ${current}.`,
          ),
          actionButton('Check for updates', () => run(api.checkForUpdates)),
        );
        break;
      case 'checking':
        root.append(text('Checking for updates…'));
        break;
      case 'available':
        root.append(
          text(`${capitalize(buildLabel(state.version))} is available.`),
          offerButton(state, 'Update now'),
        );
        appendFit(state);
        break;
      case 'downloading': {
        const progress = el('progress', { max: 100, value: state.percent });
        progress.setAttribute('aria-label', 'Download progress');
        // Only the changed parts, when the update downloads partially.
        const of =
          state.bytes === undefined ? '' : ` of ${sizeLabel(state.bytes)}`;
        root.append(
          text(
            `Downloading ${buildLabel(state.version)}… ${state.percent}%${of}`,
          ),
          progress,
        );
        const pace = paceLabel(state);
        if (pace) {
          root.append(
            el('span', { className: 'update-pace', textContent: pace }),
          );
        }
        break;
      }
      case 'installing':
        root.append(
          text(
            `Installing ${buildLabel(state.version)}. Ariadne restarts in a moment.`,
          ),
        );
        break;
      case 'ready':
        root.append(
          text(`${capitalize(buildLabel(state.version))} is ready.`),
          offerButton(state, 'Restart to update'),
        );
        appendFit(state);
        break;
      case 'error':
        root.append(
          text(state.message),
          actionButton('Try again', () => run(api.checkForUpdates)),
        );
        break;
    }
    if (state.rolledBack) {
      const note = el('p', { className: 'update-rolled-back' });
      note.setAttribute('role', 'status');
      note.textContent = `${capitalize(buildLabel(state.rolledBack.version))} did not start (${state.rolledBack.reason}), so Ariadne went back to ${current}.`;
      root.append(note);
    }
    if (state.finishingOn) {
      const note = el('p', {
        className: 'update-finishing',
        textContent: `Agent work is finishing on ${buildLabel(state.finishingOn)}. The background service moves to ${current} once it is done.`,
      });
      root.append(note);
    }
    if (hadFocus) root.querySelector('button')?.focus();
  }

  api.onUpdateState((next) => {
    state = next;
    render();
    onAttention(updateAttention(next));
  });
  void api.getUpdateState().then((initial) => {
    // A pushed state may already be newer.
    state ??= initial;
    render();
    onAttention(state && updateAttention(state));
  });
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
