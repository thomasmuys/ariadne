import { followThemeColours } from './appearance/theme-colours.ts';
import { createCapture } from './capture.ts';
import { reportWindowErrors } from './diagnostics/report-errors.ts';

// Entry point of the quick capture window (see capture-window.ts).
reportWindowErrors(window.ariadne);
// The chosen accent and contrast, as in the main window.
followThemeColours(window.ariadne);
const capture = createCapture(
  document.getElementById('capture-root')!,
  window.ariadne,
);
// The window is reused: each time it shows, it gets focus.
window.addEventListener('focus', () => capture.focus());
capture.focus();
