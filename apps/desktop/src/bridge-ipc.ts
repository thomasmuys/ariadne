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
