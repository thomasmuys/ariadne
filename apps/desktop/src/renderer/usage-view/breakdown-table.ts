import type { UsageBreakdownBy, UsageOpens } from '@ariadne/contracts';
import { shareBar } from '../chart/share-bar.ts';
import { swatch } from '../chart/stacked-bars.ts';
import { button, el, keepingFocus } from '../dom.ts';
import {
  BREAKDOWN_LABELS,
  BREAKDOWN_TABS,
  type BreakdownLine,
} from './breakdown-lines.ts';
import { segmented } from './segmented.ts';

/*
 * The Usage view's Breakdown: its heading, Copy as CSV, the switch between
 * Model, Project, Tool, Account, Day and Top runs, and a table of lines,
 * each name a button where the line opens something.
 */

const OPENS_TITLES: Record<UsageOpens['kind'], string> = {
  project: 'Show this project’s usage',
  tool: 'Show this tool’s usage',
  account: 'Show this account’s usage',
  run: 'Open the run',
  conversation: 'Open the chat',
};

export interface BreakdownTableOptions {
  choose(by: UsageBreakdownBy): void;
  copy(): void;
  open(opens: UsageOpens): void;
}

export interface BreakdownTable {
  readonly element: HTMLElement;
  readonly copyButton: HTMLButtonElement;
  mark(by: UsageBreakdownBy): void;
  draw(lines: readonly BreakdownLine[], heading: string): void;
}

const cell = (tag: 'td' | 'th', text: string, className = '') =>
  el(tag, { className, textContent: text });

function nameCell(
  line: BreakdownLine,
  open: (opens: UsageOpens) => void,
): HTMLElement {
  const { opens } = line;
  const name = opens
    ? button(line.name, () => open(opens), {
        className: 'usage-line-name',
        title: OPENS_TITLES[opens.kind],
      })
    : el('span', { className: 'usage-line-name', textContent: line.name });
  // A refresh while a run spends keeps the keys on the same row.
  name.dataset.focusKey = line.key;
  return el(
    'td',
    { className: 'usage-line' },
    el(
      'div',
      { className: 'usage-line-head' },
      swatch(line.color),
      name,
      el('span', { className: 'usage-line-detail', textContent: line.detail }),
    ),
    shareBar([{ value: line.bar, color: line.color }], 1),
  );
}

export function createBreakdownTable(
  options: BreakdownTableOptions,
): BreakdownTable {
  const tabs = segmented(
    'Break down by',
    BREAKDOWN_TABS,
    BREAKDOWN_LABELS,
    (by) => options.choose(by),
  );
  const copyButton = button('Copy as CSV', () => options.copy(), {
    className: 'small',
    title: 'Copy the breakdown shown, for a spreadsheet',
  });
  const nameHead = cell('th', '');
  nameHead.scope = 'col';
  const headings = ['#', '', 'Cost', 'Share', 'Tokens'].map((text, at) => {
    if (at === 1) return nameHead;
    const head = cell('th', text, at === 0 ? 'usage-rank' : 'usage-number');
    head.scope = 'col';
    return head;
  });
  const body = el('tbody');
  const table = el(
    'table',
    { className: 'usage-breakdown-table' },
    el('thead', {}, el('tr', {}, ...headings)),
    body,
  );
  const element = el(
    'section',
    { className: 'usage-breakdown' },
    el(
      'div',
      { className: 'usage-breakdown-head' },
      el('h2', { className: 'usage-heading', textContent: 'Breakdown' }),
      copyButton,
      tabs.group,
    ),
    table,
  );
  return {
    element,
    copyButton,
    mark: (by) => tabs.mark(by),
    draw(lines, heading) {
      nameHead.textContent = heading;
      table.setAttribute('aria-label', `Breakdown by ${heading.toLowerCase()}`);
      const had = body.contains(document.activeElement);
      keepingFocus(body, () =>
        body.replaceChildren(
          ...lines.map((line, at) =>
            el(
              'tr',
              {},
              cell('td', String(at + 1), 'usage-rank'),
              nameCell(line, options.open),
              cell(
                'td',
                line.cost,
                `usage-number${line.cost === 'Unpriced' || line.cost === 'Local' ? ' usage-quiet' : ''}`,
              ),
              cell('td', line.share, 'usage-number'),
              cell('td', line.tokens, 'usage-number'),
            ),
          ),
        ),
      );
      copyButton.disabled = lines.length === 0;
      // The row the keys were on is gone: they go to the first row.
      if (had && !body.contains(document.activeElement))
        (
          body.querySelector<HTMLElement>('button.usage-line-name') ??
          copyButton
        ).focus();
    },
  };
}
