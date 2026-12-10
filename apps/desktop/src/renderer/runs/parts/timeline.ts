import type { RunEvent, RunFile } from '@ariadne/contracts';
import { prettyInput, toolSummary } from '../state/run-text.ts';
import { el } from '../../dom.ts';

export interface Timeline {
  readonly element: HTMLOListElement;
  /** Adds an event at the end; a tool's result lands under its call. */
  append(event: RunEvent): void;
  clear(): void;
}

/**
 * What happened in a run: messages, tool calls and their results, notes.
 * `speaker` names who wrote the agent's messages (Claude, Codex).
 */
export function createTimeline(speaker: () => string): Timeline {
  const element = el('ol', { className: 'run-timeline' });
  element.setAttribute('aria-label', 'What happened');
  /** Tool calls on screen, so their results land under them. */
  let toolElements = new Map<string, HTMLDetailsElement>();

  function toolCall(event: Extract<RunEvent, { kind: 'tool' }>): HTMLElement {
    const summary = toolSummary(event.name, event.input);
    const details = el(
      'details',
      { className: 'run-tool' },
      el(
        'summary',
        {},
        el('span', { className: 'run-tool-name', textContent: event.name }),
        summary ? ` ${summary}` : '',
      ),
      el('pre', { textContent: prettyInput(event.input) }),
    );
    toolElements.set(event.toolUseId, details);
    return el('li', { className: 'run-event' }, details);
  }

  function toolResult(
    event: Extract<RunEvent, { kind: 'toolResult' }>,
  ): HTMLElement | undefined {
    const output = el('pre', {
      className: event.isError ? 'run-output run-output-error' : 'run-output',
      textContent: event.text || '(no output)',
    });
    const details = toolElements.get(event.toolUseId);
    if (!details) return el('li', { className: 'run-event' }, output);
    details.append(output);
    if (event.isError) details.classList.add('run-tool-failed');
    return undefined;
  }

  function item(event: RunEvent): HTMLElement | undefined {
    switch (event.kind) {
      case 'user':
        return said('run-user', 'You', event.text);
      case 'text':
        return said('run-text', speaker(), event.text);
      case 'tool':
        return toolCall(event);
      case 'toolResult':
        return toolResult(event);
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
      case 'result':
        return result(event);
    }
  }

  return {
    element,
    append(event) {
      const added = item(event);
      if (added) element.append(added);
    },
    clear() {
      toolElements = new Map();
      element.replaceChildren();
    },
  };
}

function said(className: string, who: string, text: string): HTMLElement {
  return el(
    'li',
    { className: `run-event ${className}` },
    el('span', { className: 'run-who', textContent: who }),
    el('p', { textContent: text }),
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
