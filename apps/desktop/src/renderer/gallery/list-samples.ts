/**
 * Mail and run rows in the gallery: edge to edge on hairlines, with a group
 * band, current and unread. The markup follows `mail/inbox-list.ts` and
 * `runs/parts/run-list-pane.ts`, which need their whole views to draw.
 */
import { el } from '../dom.ts';
import { specimen } from './specimen.ts';

function mailRow(
  from: string,
  subject: string,
  time: string,
  state: { current?: boolean; unread?: boolean } = {},
): HTMLElement {
  const button = el(
    'button',
    { type: 'button', className: 'mail-item' },
    el(
      'span',
      { className: 'mail-item-top' },
      el('span', { className: 'mail-item-from', textContent: from }),
      el('span', { className: 'mail-item-time', textContent: time }),
    ),
    el('span', { className: 'mail-item-subject', textContent: subject }),
  );
  button.setAttribute('aria-current', String(state.current ?? false));
  button.dataset.seen = String(!state.unread);
  return el('li', {}, button);
}

function runRow(title: string, badge: string, meta: string): HTMLElement {
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', className: 'runs-item' },
      el('span', { className: 'runs-item-title', textContent: title }),
      el(
        'span',
        { className: 'runs-item-meta' },
        el('span', { className: 'run-badge', textContent: badge }),
        ` ${meta}`,
      ),
    ),
  );
}

/** A mail list with its current and an unread row, and a grouped run list. */
export function listSamples(): HTMLElement[] {
  const mail = el(
    'ul',
    { className: 'mail-list gallery-list' },
    mailRow('Léa Martin', 'Lunch on Friday?', 'Dec 10', { current: true }),
    mailRow('Playtest group', 'Notes from Saturday', 'Dec 8', {
      unread: true,
    }),
    mailRow('Sam Peeters', 'Invoice 2026-114', 'Dec 7'),
  );
  mail.setAttribute('aria-label', 'Sample mail');
  const runs = el(
    'ul',
    { className: 'runs-list' },
    runRow('Fix the jump physics', 'Done', '07:14 PM · Claude Code'),
    runRow('Fix the pause menu', 'Interrupted', '04:14 PM · Codex'),
  );
  runs.setAttribute('aria-label', 'Runs');
  return [
    specimen('Mail rows: current, unread, read', mail),
    specimen(
      'Run rows under a group band',
      el(
        'div',
        { className: 'gallery-list' },
        el('h2', { className: 'runs-group', textContent: 'Runs (2)' }),
        runs,
      ),
    ),
  ];
}
