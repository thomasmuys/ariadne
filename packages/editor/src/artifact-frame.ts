import {
  ArtifactHeightMessage,
  artifactUrl,
  type ArtifactSummary,
} from '@ariadne/contracts';

/** What a frame needs to know about the artifact it shows. */
export type ArtifactInfo = Pick<
  ArtifactSummary,
  'title' | 'network' | 'updatedAt'
>;

/**
 * Scripts only: no same origin (so no storage and nothing of the app's),
 * no popups, no forms, no dialogs and no leaving the frame. The app's
 * protocol also sends a Content-Security-Policy that keeps it off the
 * network unless the user allows it.
 */
export const ARTIFACT_SANDBOX = 'allow-scripts';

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
  readonly element: HTMLIFrameElement;
  /**
   * Shows this artifact. Loads it only when it is another one or it changed
   * since, so a redraw never resets what the user is doing in it.
   */
  show(id: string, info: ArtifactInfo): void;
  /** Stops the artifact; the next `show` loads it afresh. */
  reset(): void;
}

/** A sandboxed frame that runs one artifact at a time. */
export function createArtifactFrame(): ArtifactFrame {
  watchHeights();
  const element = document.createElement('iframe');
  element.className = 'artifact-frame';
  element.setAttribute('sandbox', ARTIFACT_SANDBOX);
  element.setAttribute('referrerpolicy', 'no-referrer');
  element.setAttribute('allow', '');
  element.style.height = `${START_HEIGHT}px`;
  let loaded = '';
  return {
    element,
    show(id, info) {
      element.title = `${info.title}, artifact`;
      const src = artifactUrl(id, info.updatedAt);
      if (src === loaded) return;
      loaded = src;
      element.src = src;
    },
    reset() {
      loaded = '';
      element.removeAttribute('src');
    },
  };
}

let watching = false;

/**
 * Sizes each artifact frame to the height its page asks for. One listener
 * for the window; a message counts only from a frame's own window.
 */
function watchHeights(): void {
  if (watching) return;
  watching = true;
  window.addEventListener('message', (event) => {
    const asked = ArtifactHeightMessage.safeParse(event.data);
    if (!asked.success || event.source === null) return;
    for (const frame of document.querySelectorAll<HTMLIFrameElement>(
      'iframe.artifact-frame',
    )) {
      if (frame.contentWindow === event.source) {
        frame.style.height = `${frameHeight(asked.data.ariadneArtifactHeight)}px`;
        return;
      }
    }
  });
}
