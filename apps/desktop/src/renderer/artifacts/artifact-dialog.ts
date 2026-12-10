import { createArtifactFrame, type ArtifactInfo } from '@ariadne/editor';
import { button, el } from '../dom.ts';
import { modalDialog, setOthersInert } from '../modal.ts';

export interface ArtifactDialogOptions {
  /** The artifact as it is now, or undefined once it is deleted. */
  artifact(id: string): ArtifactInfo | undefined;
  setNetwork(id: string, network: boolean): void;
}

export interface ArtifactDialog {
  readonly element: HTMLElement;
  /** Shows an artifact running, from the links to it under replies. */
  show(id: string): void;
  /** Draws it again after artifacts changed, if it is open. */
  refresh(): void;
  close(): void;
}

/**
 * An artifact running in a dialog, with its network switch: where the
 * assistant opens the artifacts a reply made. The frame stays the same
 * while it is open, so a refresh never resets what the user is doing in it.
 */
export function createArtifactDialog(
  options: ArtifactDialogOptions,
): ArtifactDialog {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'artifact-dialog-title',
    tabIndex: -1,
  });
  const state = el('p', { className: 'artifact-state' });
  const network = button('Allow web', () => {
    const info = shown && options.artifact(shown);
    if (shown && info) options.setNetwork(shown, !info.network);
  });
  network.classList.add('small');
  const frame = createArtifactFrame();
  const gone = el('p', {
    className: 'artifact-note',
    textContent: 'This artifact was deleted.',
  });
  const element = modalDialog(
    title.id,
    el('div', { className: 'artifact-dialog-head' }, title, state, network),
    frame.element,
    gone,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Close', () => close()),
    ),
  );
  element.firstElementChild?.classList.add('artifact-dialog');
  let shown: string | undefined;
  let opener: Element | null = null;

  function draw(): void {
    if (!shown) return;
    const info = options.artifact(shown);
    gone.hidden = info !== undefined;
    network.hidden = info === undefined;
    title.textContent = info?.title ?? 'Artifact';
    state.textContent = info
      ? info.network
        ? 'Can reach the web.'
        : 'Offline: it cannot reach the web or your workspace.'
      : '';
    if (info) {
      network.textContent = info.network ? 'Block web' : 'Allow web';
      // Showing may start a new view: hide or show whichever is current.
      frame.show(shown, info);
    }
    frame.element.hidden = info === undefined;
  }

  function show(id: string): void {
    opener = document.activeElement;
    shown = id;
    draw();
    element.hidden = false;
    setOthersInert(element, true);
    title.focus();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    shown = undefined;
    setOthersInert(element, false);
    // A closed artifact stops running.
    frame.reset();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }

  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return { element, show, refresh: draw, close };
}
