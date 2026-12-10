import type { RunEvent } from '@ariadne/contracts';

type ToolEvent = Extract<RunEvent, { kind: 'tool' }>;
type ToolResultEvent = Extract<RunEvent, { kind: 'toolResult' }>;

/** Events that make a row of their own: messages, notes, the end. */
export type OtherEvent = Exclude<RunEvent, ToolEvent | ToolResultEvent>;

/** One row of a run's timeline. */
export type TimelineRow =
  | { readonly key: string; readonly kind: 'event'; readonly event: OtherEvent }
  /**
   * A tool call with the results that came back for it, or results alone
   * while their call sits in an older page not loaded yet.
   */
  | {
      readonly key: string;
      readonly kind: 'tool';
      readonly toolUseId: string;
      readonly call: ToolEvent | undefined;
      readonly results: ToolResultEvent[];
    };

export type ToolRow = Extract<TimelineRow, { kind: 'tool' }>;

/**
 * A run's events as timeline rows: a tool's results under its call. Events
 * come at the end as the run streams, and at the start as older pages load,
 * so a call can arrive after its results and takes them in.
 */
export class TimelineRows {
  #rows: TimelineRow[] = [];
  /** Tool rows by their call's id. */
  readonly #tools = new Map<string, ToolRow>();

  /** The rows, oldest first: a new array after every change. */
  get rows(): readonly TimelineRow[] {
    return this.#rows;
  }

  /**
   * Adds events after the last ones, in order, and returns the tool rows
   * already there that took a result.
   */
  append(events: readonly RunEvent[]): ToolRow[] {
    const added: TimelineRow[] = [];
    const fresh = new Set<TimelineRow>();
    const grown = new Set<ToolRow>();
    for (const event of events) {
      if (event.kind === 'toolResult') {
        const row = this.#tools.get(event.toolUseId);
        if (row) {
          row.results.push(event);
          if (!fresh.has(row)) grown.add(row);
          continue;
        }
      }
      const row = this.#row(event);
      added.push(row);
      fresh.add(row);
    }
    this.#rows = [...this.#rows, ...added];
    return [...grown];
  }

  /**
   * Adds events from before the first ones, in order. A call whose results
   * stand alone further down takes them in, in its own place.
   */
  prepend(events: readonly RunEvent[]): void {
    const older = new TimelineRows();
    older.append(events);
    const taken = new Set<TimelineRow>();
    // Results shown alone further down join the older row of their call,
    // or the older results alone, so one call's results stay together.
    for (const row of older.#tools.values()) {
      const alone = this.#tools.get(row.toolUseId);
      if (!alone || alone.call) continue;
      row.results.push(...alone.results);
      taken.add(alone);
    }
    this.#rows = [
      ...older.#rows,
      ...this.#rows.filter((row) => !taken.has(row)),
    ];
    for (const [id, row] of older.#tools) this.#tools.set(id, row);
  }

  #row(event: RunEvent): TimelineRow {
    const key = String(event.id);
    if (event.kind === 'tool' || event.kind === 'toolResult') {
      const row: ToolRow = {
        key,
        kind: 'tool',
        toolUseId: event.toolUseId,
        call: event.kind === 'tool' ? event : undefined,
        results: event.kind === 'toolResult' ? [event] : [],
      };
      this.#tools.set(event.toolUseId, row);
      return row;
    }
    return { key, kind: 'event', event };
  }
}
