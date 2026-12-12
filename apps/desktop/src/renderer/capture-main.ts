import { followThemeColours } from './appearance/theme-colours.ts';
import { createCapture } from './capture/quick-capture.ts';
import { reportWindowErrors } from './diagnostics/report-errors.ts';

// Entry point of the quick capture window (see capture-window.ts).
reportWindowErrors(window.ariadne);
// The chosen accent and contrast, as in the main window.
followThemeColours(window.ariadne);
const root = document.getElementById('capture-root')!;
const capture = createCapture(root, window.ariadne);
// The window grows for the page list and chips, and shrinks back. Only a new
// height is sent: the window's width is fixed, and answering a width change
// with a resize is how the box once grew wider each time it opened.
let sentHeight = 0;
new ResizeObserver(() => {
  // Its 1 px border, above and below.
  const height = Math.ceil(root.getBoundingClientRect().height) + 2;
  if (height === sentHeight) return;
  sentHeight = height;
  window.ariadne.fitCapture(height);
}).observe(root);
// The window is reused: each time it shows, main says so.
window.ariadne.onCaptureShown(() => capture.focus());
capture.focus();
