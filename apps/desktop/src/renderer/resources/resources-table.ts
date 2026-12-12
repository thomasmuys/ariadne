// Settings › Diagnostics' Memory and CPU: each part of Ariadne, live
// while the section shows (#1088).
import { resourcePartName, type ResourceUse } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import {
  cpuText,
  followResources,
  memoryText,
  PART_HELP,
} from './follow-resources.ts';

/** The heading's id, which settings search and Ctrl+K open on. */
export const RESOURCES_HEADING_ID = 'diagnostics-resources';

const cell = (tag: 'th' | 'td', text: string, className?: string) =>
  el(tag, { textContent: text, ...(className ? { className } : {}) });

/** A row: the part's name as its header, then memory and CPU. */
function row(name: string, help?: string): HTMLTableRowElement {
  const header = cell('th', name);
  header.scope = 'row';
  if (help) header.title = help;
  return el(
    'tr',
    {},
    header,
    cell('td', '', 'number'),
    cell('td', '', 'number'),
  );
}

/** Sets a row's text, only where it changed, so nothing redraws under the user. */
function fill(tr: HTMLTableRowElement, texts: readonly string[]): void {
  texts.forEach((text, at) => {
    const target = tr.children[at];
    if (target && target.textContent !== text) target.textContent = text;
  });
}

/**
 * Keeps one row per part and the total last. Rows are made or removed only
 * when a part comes or goes (the background service); otherwise only the
 * numbers change.
 */
function drawRows(body: HTMLTableSectionElement, use: ResourceUse): void {
  const ids = use.lines.map((line) => line.id).join(' ') + ' total';
  if (body.dataset.parts !== ids) {
    body.replaceChildren(
      ...use.lines.map((line) => row('', PART_HELP[line.id])),
      row('Total'),
    );
    body.lastElementChild?.classList.add('resources-total');
    body.dataset.parts = ids;
  }
  const rows = [...body.querySelectorAll('tr')];
  use.lines.forEach((line, at) =>
    fill(rows[at]!, [
      resourcePartName(line),
      memoryText(line.memoryMb),
      cpuText(line.cpuPercent),
    ]),
  );
  fill(rows.at(-1)!, [
    'Total',
    memoryText(use.memoryMb),
    cpuText(use.cpuPercent),
  ]);
}

/**
 * The Memory and CPU part of Diagnostics: a heading, a line on what the
 * numbers mean, and the table, read every few seconds while shown.
 */
export function createResourcesTable(read: () => Promise<ResourceUse>): {
  element: HTMLElement;
  show(): void;
  hide(): void;
} {
  const heading = el('h3', {
    id: RESOURCES_HEADING_ID,
    className: 'settings-subhead',
    textContent: 'Memory and CPU',
  });
  heading.tabIndex = -1;
  const intro = el('p', {
    className: 'settings-intro',
    textContent:
      'What each part of Ariadne uses now, updated every 2 seconds. CPU is a share of your whole computer.',
  });
  const head = el(
    'tr',
    {},
    cell('th', 'Part'),
    cell('th', 'Memory', 'number'),
    cell('th', 'CPU', 'number'),
  );
  for (const th of head.querySelectorAll('th')) th.scope = 'col';
  const body = el('tbody');
  const table = el(
    'table',
    { className: 'resources-table' },
    el('thead', {}, head),
    body,
  );
  table.setAttribute('aria-labelledby', RESOURCES_HEADING_ID);
  const status = el('p', { className: 'settings-intro resources-status' });
  status.setAttribute('aria-live', 'polite');
  const element = el(
    'section',
    { className: 'resources' },
    heading,
    intro,
    table,
    status,
  );
  table.hidden = true;

  const follower = followResources(
    read,
    (use) => {
      drawRows(body, use);
      table.hidden = false;
      status.textContent =
        use.host === 'connected'
          ? ''
          : "Ariadne's background service is not connected, so its parts are left out.";
    },
    (error) => {
      status.textContent = `Could not read memory and CPU: ${errorText(error)}`;
    },
  );
  return { element, show: follower.start, hide: follower.stop };
}
