import type { AriadneBridge } from '../../../ipc.ts';

/**
 * Asks the host to watch one project's shared folder at a time, for a
 * window that shows it; `stop` lets it go. A host that went away watches
 * nothing, so failures need no word.
 */
export class FolderWatch {
  readonly #api: Pick<AriadneBridge, 'call'>;
  #watching: string | undefined;

  constructor(api: Pick<AriadneBridge, 'call'>) {
    this.#api = api;
  }

  watch(projectId: string): void {
    if (this.#watching === projectId) return;
    this.stop();
    this.#watching = projectId;
    this.#api
      .call('sharedFiles.watch', { projectId, on: true })
      .catch(() => {});
  }

  /** Asks again on the next `watch`, as after the host restarted. */
  forget(): void {
    this.#watching = undefined;
  }

  stop(): void {
    const was = this.#watching;
    if (was === undefined) return;
    this.#watching = undefined;
    this.#api
      .call('sharedFiles.watch', { projectId: was, on: false })
      .catch(() => {});
  }
}
