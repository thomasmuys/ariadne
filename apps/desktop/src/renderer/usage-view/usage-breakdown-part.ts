import type {
  UsageBreakdownBy,
  UsageFilter,
  UsageOpens,
  UsageSummary,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import type { ShowNotice } from '../notice.ts';
import {
  breakdownCsv,
  breakdownLines,
  columnHeading,
} from './breakdown-lines.ts';
import { createBreakdownTable } from './breakdown-table.ts';
import {
  createUsageFilters,
  withFilter,
  withSource,
  type SourceChoice,
} from './usage-filters.ts';
import type { UsagePrefs } from './usage-prefs.ts';

/*
 * The Usage view's filters and Breakdown, wired to what they change: a
 * filter or breakdown chosen is kept and loaded, a row opens its filter or
 * its run or chat, and Copy as CSV copies the lines shown.
 */

export interface BreakdownPartOptions {
  prefs: UsagePrefs;
  api: Pick<AriadneBridge, 'copyText'>;
  /** The summary shown, if any. */
  shown(): UsageSummary | undefined;
  /** Whether the view shows, so it may take the keys. */
  visible(): boolean;
  /** Marks the switches and loads what is now asked for. */
  reload(): void;
  openRun(id: string): void;
  openConversation(id: string): void;
  showNotice: ShowNotice;
}

export function createBreakdownPart(options: BreakdownPartOptions) {
  const { prefs } = options;

  function showFilter(next: UsageFilter): void {
    prefs.filter = next;
    options.reload();
  }

  function showSource(where: SourceChoice): void {
    showFilter(withSource(prefs.filter, where));
  }

  function showBreakdown(next: UsageBreakdownBy): void {
    prefs.by = next;
    options.reload();
  }

  function clearFilters(): void {
    showFilter({});
    // Clear, or the empty state's button, goes away with the filters: the
    // keys go to the first filter.
    if (options.visible()) filters.pickers.project.focus();
  }

  /**
   * A project, tool or account row shows its usage alone, by model, with
   * the keys on its filter; a run or chat opens.
   */
  function openRow(opens: UsageOpens): void {
    if (opens.kind === 'run') return options.openRun(opens.id);
    if (opens.kind === 'conversation')
      return options.openConversation(opens.id);
    prefs.by = 'model';
    showFilter(withFilter(prefs.filter, opens.kind, opens.id ?? 'none'));
    filters.pickers[opens.kind].focus();
  }

  function copyCsv(): void {
    const summary = options.shown();
    if (!summary) return;
    const lines = breakdownLines(summary, prefs.countIn);
    const rows = `${lines.length} ${lines.length === 1 ? 'row' : 'rows'}`;
    options.api.copyText(breakdownCsv(summary, lines, prefs.countIn)).then(
      () => options.showNotice(`Copied ${rows} as CSV`),
      (error: unknown) =>
        options.showNotice(`Could not copy: ${errorText(error)}`),
    );
  }

  const filters = createUsageFilters({
    change: (kind, value) => showFilter(withFilter(prefs.filter, kind, value)),
    source: showSource,
    clear: clearFilters,
  });
  const table = createBreakdownTable({
    choose: showBreakdown,
    copy: copyCsv,
    open: openRow,
  });

  return {
    filters: filters.element,
    breakdown: table.element,
    showBreakdown,
    showSource,
    clearFilters,
    copyCsv,
    /** Marks the breakdown and filters chosen, with the menus `summary` offers. */
    mark(summary: UsageSummary | undefined): void {
      table.mark(prefs.by);
      // Until the host says, use outside Ariadne counts (its default).
      filters.show(summary?.choices, prefs.filter, summary?.outside ?? true);
    },
    draw(summary: UsageSummary): void {
      table.draw(
        breakdownLines(summary, prefs.countIn),
        columnHeading(summary.breakdown.by, summary.range === '24h'),
      );
    },
  };
}
