import { followThemeColours } from './appearance/theme-colours.ts';
import { createCapture } from './capture/quick-capture.ts';
import { reportWindowErrors } from './diagnostics/report-errors.ts';

// Entry point of the quick capture window (see capture-window.ts).
reportWindowErrors(window.ariadne);
// The chosen accent and contrast, as in the main window.
followThemeColours(window.ariadne);
const root = document.getElementById('capture-root')!;
const capture = createCapture(root, window.ariadne);
// The window grows for the page list and chips, and shrinks back.
new ResizeObserver(() => {
  // Its 1 px border, above and below.
  window.ariadne.fitCapture(Math.ceil(root.getBoundingClientRect().height) + 2);
}).observe(root);
// The window is reused: each time it shows, main says so.
window.ariadne.onCaptureShown(() => capture.focus());
capture.focus();
