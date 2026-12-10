import type { AriadneBridge } from '../ipc.ts';
import { buildLabel, type UpdateState } from '../update-state.ts';

type UpdateApi = Pick<
  AriadneBridge,
  | 'getUpdateState'
  | 'onUpdateState'
  | 'checkForUpdates'
  | 'updateNow'
  | 'setUpdateToken'
  | 'openExternal'
>;

/** GitHub's page for a new fine-grained token. */
export const NEW_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new';

/** What the Settings button says while an update needs the user, if anything. */
export function updateAttention(state: UpdateState): string | undefined {
  switch (state.status) {
    case 'available':
      return 'An update is available.';
    case 'ready':
      return 'An update is ready to install.';
    case 'needs-token':
      return 'Updates need a GitHub token.';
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
  root.addEventListener('focusout', () => {
    if (stale) setTimeout(render);
  });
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
      .catch((error: unknown) => {
        showError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        busy = false;
        render();
      });
  };

  let tokenError = '';
  const showError = (message: string) => {
    // Electron prefixes errors thrown in main with where they came from.
    tokenError = message.replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      '',
    );
  };

  function button(label: string, onClick: () => void): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener('click', onClick);
    return element;
  }

  function text(content: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.textContent = content;
    return span;
  }

  function tokenForm(refused: boolean): HTMLFormElement {
    const form = document.createElement('form');
    form.className = 'update-token';
    const intro = document.createElement('p');
    intro.textContent = refused
      ? 'GitHub refused the update token. Paste a new one.'
      : 'To get updates, Ariadne needs a GitHub token that can read the ariadne repository (Contents: read-only).';
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'github_pat_…';
    input.setAttribute('aria-label', 'GitHub token for updates');
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = 'Save';
    save.disabled = busy;
    const create = button('Create one on GitHub', () => {
      void api.openExternal(NEW_TOKEN_URL);
    });
    form.append(intro, input, save, create);
    if (tokenError) {
      const error = document.createElement('p');
      error.className = 'update-error';
      error.setAttribute('role', 'alert');
      error.textContent = tokenError;
      form.append(error);
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const token = input.value.trim();
      if (!token) return;
      tokenError = '';
      run(() => api.setUpdateToken(token));
    });
    return form;
  }

  function render(): void {
    // Never redraw under the user's typing or press; redraw once they leave
    // the field or let go.
    if (
      !busy &&
      (pressing ||
        (document.activeElement instanceof HTMLInputElement &&
          root.contains(document.activeElement)))
    ) {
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
          button('Check for updates', () => run(api.checkForUpdates)),
        );
        break;
      case 'checking':
        root.append(text('Checking for updates…'));
        break;
      case 'needs-token':
        root.append(tokenForm(state.refused));
        break;
      case 'available':
        root.append(
          text(`${capitalize(buildLabel(state.version))} is available.`),
          button('Update now', () => run(api.updateNow)),
        );
        break;
      case 'downloading': {
        const progress = document.createElement('progress');
        progress.max = 100;
        progress.value = state.percent;
        progress.setAttribute('aria-label', 'Download progress');
        root.append(
          text(`Downloading ${buildLabel(state.version)}… ${state.percent}%`),
          progress,
        );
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
          button('Restart to update', () => run(api.updateNow)),
        );
        break;
      case 'error':
        root.append(
          text(state.message),
          button('Try again', () => run(api.checkForUpdates)),
        );
        break;
    }
    if (state.rolledBack) {
      const note = document.createElement('p');
      note.className = 'update-rolled-back';
      note.setAttribute('role', 'status');
      note.textContent = `${capitalize(buildLabel(state.rolledBack.version))} did not start (${state.rolledBack.reason}), so Ariadne went back to ${current}.`;
      root.append(note);
    }
    if (state.finishingOn) {
      const note = document.createElement('p');
      note.className = 'update-finishing';
      note.textContent = `Agent work is finishing on ${buildLabel(state.finishingOn)}. The background service moves to ${current} once it is done.`;
      root.append(note);
    }
    if (hadFocus) root.querySelector('button')?.focus();
  }

  api.onUpdateState((next) => {
    state = next;
    if (next.status !== 'needs-token') tokenError = '';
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
