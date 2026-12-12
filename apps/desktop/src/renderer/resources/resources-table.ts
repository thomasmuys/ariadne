// Settings › Diagnostics' Memory and CPU: each part of Ariadne, live
// while the section shows (#1088).
import type { ResourceUse } from '../../resources/channels.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import {
  cpuText,
  followResources,
  memoryText,
  PART_HELP,
  partName,
} from './follow-resources.ts';

/** The heading's id, which settings search and Ctrl+K open on. */
export const RESOURCES_HEADING_ID = 'diagnostics-resources';

const cell = (tag: 'th' | 'td', text: string, className?: string) =>
  el(tag, { textContent: text, ...(className ? { className } : {}) });

/** The table's rows for one reading, its total last. */
function rows(use: ResourceUse): HTMLTableRowElement[] {
  const lines = use.lines.map((line) => {
    const name = cell('th', partName(line));
    name.scope = 'row';
    name.title = PART_HELP[line.id];
    return el(
      'tr',
      {},
      name,
      cell('td', memoryText(line.memoryMb), 'number'),
      cell('td', cpuText(line.cpuPercent), 'number'),
    );
  });
  const total = cell('th', 'Total');
  total.scope = 'row';
  const totalRow = el(
    'tr',
    { className: 'resources-total' },
    total,
    cell('td', memoryText(use.memoryMb), 'number'),
    cell('td', cpuText(use.cpuPercent), 'number'),
  );
  return [...lines, totalRow];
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
      body.replaceChildren(...rows(use));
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
