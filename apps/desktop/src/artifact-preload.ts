import { ipcRenderer } from 'electron';
import { ARTIFACT_HEIGHT_CHANNEL } from '@ariadne/contracts';

/*
 * Runs in every artifact view, in a world of its own apart from the
 * artifact's scripts, which can't reach it. It only tells the page around
 * the view how tall the artifact is, so it shows without a scrollbar of its
 * own; that page caps what it takes.
 */

let last = -1;
function send(): void {
  const height = Math.ceil(
    document.documentElement.getBoundingClientRect().height,
  );
  if (height === last) return;
  last = height;
  ipcRenderer.sendToHost(ARTIFACT_HEIGHT_CHANNEL, height);
}

window.addEventListener('DOMContentLoaded', () => {
  new ResizeObserver(send).observe(document.documentElement);
  send();
});
window.addEventListener('load', send);
