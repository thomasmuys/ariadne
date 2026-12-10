import type { RunEvent, RunFile } from '@ariadne/contracts';

/**
 * Where events stand for a run the view shows. Event ids increase within a
 * run but are shared by all runs, so they skip numbers: a run's events are
 * the ones after the last taken, in id order.
 */
export class RunEvents {
  #first: number | undefined;
  #last = 0;
  readonly #files = new Map<string, RunFile>();

  /** The id of the last event taken; a catch-up asks for events after it. */
  get last(): number {
    return this.#last;
  }

  /** The id of the first event taken; older pages load before it. */
  get first(): number | undefined {
    return this.#first;
  }

  /** Files the run touched, by path. */
  get files(): RunFile[] {
    return [...this.#files.values()].sort((a, b) =>
      a.path.localeCompare(b.path),
    );
  }

  /** Takes the events after the last one taken, and returns them in order. */
  take(events: readonly RunEvent[]): RunEvent[] {
    const added = [...events]
      .sort((a, b) => a.id - b.id)
      .filter((event) => event.id > this.#last);
    if (added.length > 0) {
      this.#last = added.at(-1)!.id;
      this.#first ??= added[0]!.id;
    }
    return added;
  }

  /** Takes the events before the first one taken, and returns them in order. */
  takeOlder(events: readonly RunEvent[]): RunEvent[] {
    const first = this.#first;
    if (first === undefined) return this.take(events);
    const added = [...events]
      .sort((a, b) => a.id - b.id)
      .filter((event) => event.id < first);
    if (added.length > 0) this.#first = added[0]!.id;
    return added;
  }

  /** Adds files, keeping the latest change to each. */
  takeFiles(files: readonly RunFile[]): boolean {
    let changed = false;
    for (const file of files) {
      const known = this.#files.get(file.path);
      if (known && known.at >= file.at && known.change === file.change)
        continue;
      // A file once written stays written, as the host records it.
      const change =
        known?.change === 'written' && file.change === 'edited'
          ? 'written'
          : file.change;
      this.#files.set(file.path, { ...file, change });
      changed = true;
    }
    return changed;
  }
}
