/**
 * The part of Electron's `ipcRenderer` the preload bridge uses. Each feature's
 * `*-channels.ts` builds its part of `window.ariadne` on top of it, so those
 * modules stay free of Electron and the preload needs no change per feature.
 */
export interface RendererIpc {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  send(channel: string, ...args: unknown[]): void;
  on(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => void,
  ): unknown;
  off(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => void,
  ): unknown;
  /**
   * Where a dropped or pasted file is on disk (Electron's `webUtils`); left
   * out where there is no disk behind the window, as in tests.
   */
  pathForFile?(file: File): string;
}

/**
 * Calls `listener` with what main sends on `channel`, until the returned
 * function is called. Main sends only values of the type the channel names.
 */
export function listen<T>(
  ipc: RendererIpc,
  channel: string,
  listener: (value: T) => void,
): () => void {
  const handler = (_event: unknown, value: unknown) => listener(value as T);
  ipc.on(channel, handler);
  return () => ipc.off(channel, handler);
}

/**
 * Like `listen`, for a channel many views follow: one IPC listener hands each
 * value to all of them. `ipcRenderer` is an event emitter, so a listener per
 * view passes Node's limit of ten and prints a leak warning (#349).
 * Each call of the returned function adds one subscriber and returns its own
 * unsubscribe function. A subscriber that throws does not keep the value from
 * the others; its error is thrown again on its own.
 */
export function sharedListener<T>(
  ipc: RendererIpc,
  channel: string,
): (listener: (value: T) => void) => () => void {
  const subscribers = new Set<(value: T) => void>();
  listen<T>(ipc, channel, (value) => {
    // A copy, so a subscriber added meanwhile waits for the next value, and
    // a check, so one removed meanwhile hears nothing more.
    for (const subscriber of [...subscribers]) {
      if (!subscribers.has(subscriber)) continue;
      try {
        subscriber(value);
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  });
  return (listener) => {
    // A wrapper, so the same function subscribed twice unsubscribes once each.
    const subscriber = (value: T) => listener(value);
    subscribers.add(subscriber);
    return () => subscribers.delete(subscriber);
  };
}
