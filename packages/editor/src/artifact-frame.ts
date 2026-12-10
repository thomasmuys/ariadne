import {
  ARTIFACT_HEIGHT_CHANNEL,
  ArtifactHeight,
  artifactPartition,
  artifactUrl,
  type ArtifactSummary,
} from '@ariadne/contracts';

/** What a frame needs to know about the artifact it shows. */
export type ArtifactInfo = Pick<
  ArtifactSummary,
  'title' | 'network' | 'updatedAt'
>;

/** Heights a frame may ask for, in pixels: an artifact can send any number. */
export const MIN_ARTIFACT_HEIGHT = 80;
export const MAX_ARTIFACT_HEIGHT = 1600;
const START_HEIGHT = 240;

/** A height an artifact asked for, kept within the limits. */
export function frameHeight(asked: number): number {
  return Math.round(
    Math.min(Math.max(asked, MIN_ARTIFACT_HEIGHT), MAX_ARTIFACT_HEIGHT),
  );
}

export interface ArtifactFrame {
  /** The view on screen. It is replaced when the artifact must start afresh. */
  readonly element: HTMLElement;
  /**
   * Shows this artifact. Loads it only when it is another one or it changed
   * since, so a redraw never resets what the user is doing in it.
   */
  show(id: string, info: ArtifactInfo): void;
  /** Stops the artifact; the next `show` loads it afresh. */
  reset(): void;
}

/**
 * One artifact at a time, in a view of its own (an Electron `webview`):
 * its own page, process and session, apart from the app's. The desktop
 * app locks that view down when it attaches (sandbox, no preload of the
 * page's, artifacts only) and serves the artifact with a policy that keeps
 * it to its own code. Offline artifacts run in a session with no way out,
 * so not even WebRTC reaches the network.
 */
export function createArtifactFrame(): ArtifactFrame {
  let element = createView();
  let loaded = '';
  let partition = '';

  /** A fresh view in place of the current one, which stops with it. */
  function replace(): void {
    const next = createView();
    // Keep the size it had, so the page does not jump while it loads.
    next.style.height = element.style.height;
    element.replaceWith(next);
    element = next;
    loaded = partition = '';
  }

  return {
    get element() {
      return element;
    },
    show(id, info) {
      const src = artifactUrl(id, info.updatedAt);
      const wanted = artifactPartition(info.network);
      // A view keeps the session it first loaded in.
      if (partition && wanted !== partition) replace();
      // The page inside has no name of its own: name the view around it.
      element.setAttribute('aria-label', `${info.title}, artifact`);
      if (src === loaded) return;
      if (!partition) {
        element.setAttribute('partition', wanted);
        partition = wanted;
      }
      loaded = src;
      element.setAttribute('src', src);
    },
    reset() {
      replace();
    },
  };
}

function createView(): HTMLElement {
  const view = document.createElement('webview');
  view.className = 'artifact-frame';
  view.setAttribute('role', 'group');
  view.style.height = `${START_HEIGHT}px`;
  // The app's script in the view reports the height its page needs.
  view.addEventListener('ipc-message', (event) => {
    const { channel, args } = event as Event & {
      channel?: unknown;
      args?: unknown;
    };
    if (channel !== ARTIFACT_HEIGHT_CHANNEL || !Array.isArray(args)) return;
    const asked = ArtifactHeight.safeParse(args[0]);
    if (asked.success) view.style.height = `${frameHeight(asked.data)}px`;
  });
  return view;
}
