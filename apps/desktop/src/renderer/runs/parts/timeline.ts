import type { RunEvent, RunFile } from '@ariadne/contracts';
import { prettyInput, toolSummary } from '../tool-text.ts';
import {
  TimelineRows,
  type TimelineRow,
  type OtherEvent,
  type ToolRow,
} from '../state/timeline-rows.ts';
import { el } from '../../dom.ts';
import { createVirtualList } from '../../virtual-list/virtual-list.ts';
import type { RunNotes } from '../../project-memory/run-notes.ts';

export interface Timeline {
  readonly element: HTMLOListElement;
  /** Adds events at the end; a tool's result lands under its call. */
  append(events: readonly RunEvent[]): void;
  /** Adds events from before the first ones, as older pages load. */
  prepend(events: readonly RunEvent[]): void;
  clear(): void;
}

/** A guess at a row's height before it is drawn: one line of text. */
const ROW_HEIGHT = 40;

/**
 * What happened in a run: messages, tool calls and their results, notes.
 * `speaker` names who wrote the agent's messages (Claude, Codex); `notes`
 * draws the notes it saved to project memory. Long runs draw only the rows
 * in view, so twenty thousand events open as fast as twenty.
 */
export function createTimeline(
  speaker: () => string,
  notes: Pick<RunNotes, 'row'>,
): Timeline {
  const element = el('ol', { className: 'run-timeline' });
  element.setAttribute('aria-label', 'What happened');
  let rows = new TimelineRows();
  /** Tool rows the user opened, so they stay open when drawn again. */
  let opened = new Set<string>();
  const list = createVirtualList<TimelineRow>({
    container: element,
    key: (row) => row.key,
    render: (row) => (row.kind === 'tool' ? toolRow(row) : item(row.event)),
    spacer: () => el('li'),
    rowHeight: ROW_HEIGHT,
  });

  function toolRow(row: ToolRow): HTMLElement {
    if (!row.call) {
      const alone = el('li', { className: 'run-event' });
      addResults(alone, row);
      return alone;
    }
    const summary = toolSummary(row.call.name, row.call.input);
    const details = el(
      'details',
      { className: 'run-tool' },
      el(
        'summary',
        {},
        el('span', { className: 'run-tool-name', textContent: row.call.name }),
        summary ? ` ${summary}` : '',
      ),
      el('pre', { textContent: prettyInput(row.call.input) }),
    );
    details.open = opened.has(row.key);
    details.addEventListener('toggle', () => {
      if (details.open) opened.add(row.key);
      else opened.delete(row.key);
    });
    addResults(details, row);
    return el('li', { className: 'run-event' }, details);
  }

  function item(event: OtherEvent): HTMLElement {
    switch (event.kind) {
      case 'user':
        return said('run-user', 'You', event.text);
      case 'text':
        return said('run-text', speaker(), event.text);
      case 'permission':
        return note(
          {
            asked: `Asked to use ${event.tool}.`,
            allowed: `${event.tool} allowed.`,
            denied: `${event.tool} denied.`,
          }[event.answer],
        );
      case 'note':
        return note(event.text);
      case 'remembered':
        return notes.row(event);
      case 'result':
        return result(event);
    }
  }

  return {
    element,
    append(events) {
      const grown = rows.append(events);
      list.update(rows.rows);
      // Rows drawn already take their new results in place, so a row the
      // user has open or focused stays as it is.
      for (const row of grown) {
        const drawn = list.row(row.key);
        const target = drawn?.querySelector('details') ?? drawn;
        if (target) addResults(target, row);
      }
    },
    prepend(events) {
      rows.prepend(events);
      list.update(rows.rows);
    },
    clear() {
      rows = new TimelineRows();
      opened = new Set();
      list.setItems([]);
    },
  };
}

/** Adds the results of `row` that `target` does not show yet. */
function addResults(target: HTMLElement, row: ToolRow): void {
  const shown = target.querySelectorAll(':scope > .run-output').length;
  for (const result of row.results.slice(shown)) {
    target.append(
      el('pre', {
        className: result.isError
          ? 'run-output run-output-error'
          : 'run-output',
        textContent: result.text || '(no output)',
      }),
    );
    if (result.isError && target.localName === 'details')
      target.classList.add('run-tool-failed');
  }
}

function said(className: string, who: string, text: string): HTMLElement {
  const words = el('p', { textContent: text });
  // An agent's words can be saved with Remember in project.
  if (className === 'run-text') words.dataset['remember'] = '';
  return el(
    'li',
    { className: `run-event ${className}` },
    el('span', { className: 'run-who', textContent: who }),
    words,
  );
}

function note(text: string): HTMLElement {
  return el('li', { className: 'run-event run-note', textContent: text });
}

function result(event: Extract<RunEvent, { kind: 'result' }>): HTMLElement {
  return el(
    'li',
    {
      className: event.isError
        ? 'run-event run-result run-result-error'
        : 'run-event run-result',
    },
    el('span', {
      className: 'run-who',
      textContent: event.isError ? 'Stopped on an error' : 'Finished',
    }),
    event.text ? el('p', { textContent: event.text }) : '',
  );
}

export interface ChangedFiles {
  readonly element: HTMLElement;
  show(files: readonly RunFile[]): void;
}

/** The files a run wrote or edited, as the conversation lists them. */
export function createChangedFiles(): ChangedFiles {
  const element = el('section', { className: 'run-files' });
  element.setAttribute('aria-label', 'Changed files');
  return {
    element,
    show(files) {
      element.replaceChildren(...(files.length === 0 ? [] : fileList(files)));
    },
  };
}

function fileList(files: readonly RunFile[]): Node[] {
  return [
    el('h3', { textContent: `Changed files (${files.length})` }),
    el(
      'ul',
      {},
      ...files.map((file) =>
        el(
          'li',
          {},
          el('code', { textContent: file.path }),
          el('span', {
            className: 'run-file-change',
            textContent: file.change === 'written' ? ' written' : ' edited',
          }),
        ),
      ),
    ),
  ];
}
