import type { BrowserWindow } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import {
  HISTORY_STEP_CHANNEL,
  historyStepOf,
  type HistoryStep,
} from './channels.ts';

/**
 * Hands the mouse's back and forward buttons to each window. Windows and
 * Linux report them as `app-command`, wherever the pointer is: over the
 * window's own page or a web tab, whose page the window never hears from.
 * The Browser's tab gets them first (`stepTab` says whether it took the
 * step); otherwise the window steps through the places it showed. macOS
 * reports the buttons as mouse events in the page instead (see
 * `renderer/app-history/`).
 */
export function setUpHistoryButtons(
  windows: AppWindows,
  stepTab: (window: BrowserWindow, step: HistoryStep) => boolean,
): void {
  windows.onCreate((window) => {
    window.on('app-command', (event, command) => {
      const step = historyStepOf(command);
      if (!step) return;
      event.preventDefault();
      if (!stepTab(window, step)) stepWindow(window, step);
    });
  });
}

/** Asks a window to step through the places it showed. */
export function stepWindow(window: BrowserWindow, step: HistoryStep): void {
  if (!window.isDestroyed()) {
    window.webContents.send(HISTORY_STEP_CHANNEL, step);
  }
}
