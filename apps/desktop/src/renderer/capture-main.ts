import { createCapture } from './capture.ts';

// Entry point of the quick capture window (see capture-window.ts).
const capture = createCapture(
  document.getElementById('capture-root')!,
  window.ariadne,
);
// The window is reused: each time it shows, it gets focus.
window.addEventListener('focus', () => capture.focus());
capture.focus();
