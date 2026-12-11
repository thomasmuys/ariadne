/** Callers waiting for tabs' loads to end: agents wait for the pages they open. */
export class LoadWaiters {
  readonly #waiting = new Map<string, (() => void)[]>();

  /** Resolves once tab `id`'s current load ends, fails or the tab closes. */
  wait(id: string): Promise<void> {
    return new Promise((resolve) => {
      this.#waiting.set(id, [...(this.#waiting.get(id) ?? []), resolve]);
    });
  }

  /** Tab `id`'s load ended, failed or the tab closed. */
  settle(id: string): void {
    const waiting = this.#waiting.get(id) ?? [];
    this.#waiting.delete(id);
    for (const resolve of waiting) resolve();
  }

  /** Every tab closed with its window. */
  settleAll(): void {
    for (const id of [...this.#waiting.keys()]) this.settle(id);
  }
}
