import type { NeedsYouItem } from '@ariadne/contracts';
import { el, uniqueId } from '../../dom.ts';
import { prettyInput, toolSummary } from '../../runs/tool-text.ts';
import { speakerOfItem } from '../state/rows.ts';
import { busyButtons } from './busy-buttons.ts';

type PermissionItem = Extract<NeedsYouItem, { kind: 'permission' }>;

export interface PermissionCard {
  readonly element: HTMLElement;
  /** Allows the call once. */
  allow(): void;
  /** Denies it, with the note typed, if any. */
  deny(): void;
  /** Turns the buttons on or off (host away, an answer on its way). */
  setEnabled(enabled: boolean): void;
}

export interface PermissionCardOptions {
  /** Sends the answer; the item leaves once the host has it. */
  answer(allow: boolean, message: string | undefined): void;
}

/**
 * A permission prompt answered in place: what the agent wants to run, in
 * full and laid out, where, and Allow once or Deny with a note for the
 * agent. There is never an Allow for many prompts at once: each is read
 * before it runs.
 */
export function createPermissionCard(
  item: PermissionItem,
  { answer }: PermissionCardOptions,
): PermissionCard {
  const summary = toolSummary(item.tool, item.input);
  const heading = el('h3', {
    className: 'needs-you-card-title',
    tabIndex: -1,
    textContent: `${speakerOfItem(item)} wants to use ${item.tool}${summary ? `: ${summary}` : ''}`,
  });
  const input = el('pre', {
    className: 'needs-you-input',
    textContent: prettyInput(item.input),
    tabIndex: 0,
  });
  input.setAttribute('aria-label', `What ${item.tool} would get`);
  const noteId = uniqueId('needs-you-note');
  const note = el('textarea', {
    id: noteId,
    className: 'needs-you-note',
    rows: 2,
    placeholder: 'Use the emulator instead',
  });
  const allowButton = el('button', {
    type: 'button',
    className: 'primary',
    textContent: 'Allow once',
    title: 'Allow once (A)',
  });
  allowButton.setAttribute('aria-keyshortcuts', 'A');
  const denyButton = el('button', {
    type: 'button',
    textContent: 'Deny',
    title: 'Deny, with the note if you wrote one (D)',
  });
  denyButton.setAttribute('aria-keyshortcuts', 'D');
  const busy = busyButtons(
    new Map([
      [allowButton, 'Allowing…'],
      [denyButton, 'Denying…'],
    ]),
  );
  const allow = () => {
    if (allowButton.disabled) return;
    busy.press(allowButton);
    answer(true, undefined);
  };
  const deny = () => {
    if (denyButton.disabled) return;
    busy.press(denyButton);
    const message = note.value.trim();
    answer(false, message === '' ? undefined : message);
  };
  allowButton.addEventListener('click', allow);
  denyButton.addEventListener('click', deny);
  const element = el(
    'section',
    { className: 'needs-you-card' },
    heading,
    el('p', {
      className: 'needs-you-hint',
      textContent: 'The run waits for your answer.',
    }),
    input,
    ...(item.folder
      ? [
          el('p', {
            className: 'needs-you-meta',
            textContent: `In ${item.folder}`,
          }),
        ]
      : []),
    el('label', {
      htmlFor: noteId,
      className: 'needs-you-label',
      textContent: `Note for ${speakerOfItem(item)} if you deny (optional)`,
    }),
    note,
    el('div', { className: 'needs-you-actions' }, allowButton, denyButton),
  );
  heading.id = uniqueId('needs-you-ask');
  element.setAttribute('aria-labelledby', heading.id);
  return {
    element,
    allow,
    deny,
    setEnabled: busy.setEnabled,
  };
}
