import type { AriadneBridge } from '../../ipc.ts';
import { reportWindowErrors } from './report-errors.ts';
import { watchSlowWindow } from './slow-window.ts';

/**
 * Sends what goes wrong in the main window, and what is slow there, to
 * Settings > Diagnostics.
 */
export function watchWindow(api: Pick<AriadneBridge, 'call'>): void {
  reportWindowErrors(api);
  watchSlowWindow(api);
}
