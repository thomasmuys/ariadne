import { BaseWindow } from 'electron';

/**
 * With no window open, Windows' sign-out and shutdown still reach Ariadne
 * through a hidden window of its own, which holds no page: `session-end`
 * comes to windows only (`powerMonitor`'s shutdown is Linux and macOS).
 * Never started while quitting, or the window list never empties.
 */
export function createSessionWatch(onEnd: () => void): {
  start(): void;
  stop(): void;
} {
  let watcher: BaseWindow | undefined;
  return {
    start() {
      if (process.platform !== 'win32' || watcher) return;
      watcher = new BaseWindow({ show: false, skipTaskbar: true });
      watcher.on('session-end', onEnd);
      watcher.on('closed', () => {
        watcher = undefined;
      });
    },
    stop() {
      const closing = watcher;
      watcher = undefined;
      if (closing && !closing.isDestroyed()) closing.destroy();
    },
  };
}
