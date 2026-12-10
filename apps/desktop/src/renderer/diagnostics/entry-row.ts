import {
  diagnosticText,
  type DiagnosticEntry,
  type DiagnosticLevel,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';

/**
 * What the Show filter offers: the least serious level to list, or only
 * what was slow.
 */
export type ShowChoice = DiagnosticLevel | 'slow';
export const SHOW_LABELS: Record<ShowChoice, string> = {
  error: 'Errors only',
  warning: 'Warnings and errors',
  slow: 'Slow',
  info: 'Everything',
};

/** The level as an entry's chip says it. */
export const LEVEL_WORDS: Record<DiagnosticLevel, string> = {
  error: 'Error',
  warning: 'Warning',
  info: 'Info',
};

const TIME = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** When an entry happened, as the user's locale writes it. */
export function timeLabel(at: string): string {
  return TIME.format(new Date(at));
}

/** The entries as text, for the clipboard. */
export function entriesText(entries: readonly DiagnosticEntry[]): string {
  return entries.map(diagnosticText).join('\n');
}

/**
 * One entry: a row with its time, level, source and message, which opens
 * to show its details and a Copy button.
 */
export function entryRow(
  entry: DiagnosticEntry,
  {
    open,
    onToggle,
    copy,
  }: {
    open: boolean;
    onToggle: (open: boolean) => void;
    copy: (text: string) => void;
  },
): HTMLElement {
  const summary = el(
    'summary',
    { className: 'diagnostic-summary' },
    el('time', {
      className: 'diagnostic-time',
      dateTime: entry.at,
      textContent: timeLabel(entry.at),
    }),
    el('span', {
      className: 'diagnostic-level',
      textContent: entry.kind === 'slow' ? 'Slow' : LEVEL_WORDS[entry.level],
    }),
    el('span', { className: 'diagnostic-source', textContent: entry.source }),
    el('span', { className: 'diagnostic-message', textContent: entry.message }),
  );
  summary.dataset['level'] = entry.level;
  if (entry.kind) summary.dataset['kind'] = entry.kind;
  const details = el('details', { className: 'diagnostic', open }, summary);
  details.addEventListener('toggle', () => onToggle(details.open));
  const fields = Object.entries(entry.details ?? {});
  details.append(
    fields.length > 0
      ? el(
          'dl',
          { className: 'diagnostic-details' },
          ...fields.flatMap(([name, value]) => [
            el('dt', { textContent: name }),
            el('dd', { textContent: value }),
          ]),
        )
      : el('p', {
          className: 'diagnostic-none',
          textContent: 'No more details.',
        }),
    button('Copy entry', () => copy(diagnosticText(entry)), {
      className: 'diagnostic-copy',
    }),
  );
  return el('li', {}, details);
}
