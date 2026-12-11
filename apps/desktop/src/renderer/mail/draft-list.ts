import type { MailDraft } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { runTime } from '../runs/run-time.ts';
import { subjectLine } from './sender.ts';

export interface DraftList {
  readonly element: HTMLElement;
  /** Draws the kept new-mail drafts, marking the one in the new mail box. */
  render(drafts: readonly MailDraft[], openId: string | undefined): void;
}

/** Who a draft goes to, in a few words: the To field as typed. */
export function draftTo(draft: Pick<MailDraft, 'to' | 'cc'>): string {
  const to = draft.to.trim() || draft.cc.trim();
  return to ? `To ${to}` : 'No one yet';
}

/** The words a screen reader hears for a draft's row. */
export function draftLabel(draft: MailDraft): string {
  return [
    'Draft',
    subjectLine(draft.subject),
    draftTo(draft),
    draft.writtenBy ? `Written by ${draft.writtenBy}` : '',
    runTime(draft.updatedAt),
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * New mail not sent yet, above the inbox: what the user typed in New mail
 * and what an agent or the assistant wrote for them, marked with who. A
 * press opens one in the new mail box, where it waits for Send. Hidden
 * while there are none.
 */
export function createDraftList({
  area,
  open,
  away,
}: {
  area: HTMLElement;
  open(draft: MailDraft): void;
  /** Puts the keyboard elsewhere once the focused draft and every other went. */
  away(): void;
}): DraftList {
  const list = el('ul', { className: 'mail-list' });
  const heading = el('h2', {
    id: 'mail-drafts-heading',
    className: 'mail-drafts-heading',
    textContent: 'Drafts',
  });
  const element = el(
    'section',
    { className: 'mail-drafts', hidden: true },
    heading,
    list,
  );
  element.setAttribute('aria-labelledby', heading.id);
  let last: { drafts: readonly MailDraft[]; openId: string | undefined } = {
    drafts: [],
    openId: undefined,
  };
  // A redraw while a row is pressed would take the click.
  const guard = holdWhilePressed(area, () => draw());

  function row(draft: MailDraft): HTMLElement {
    const button = el(
      'button',
      { type: 'button', className: 'mail-item mail-draft-item' },
      el(
        'span',
        { className: 'mail-item-top' },
        el('span', {
          className: 'mail-item-from',
          textContent: draftTo(draft),
        }),
        el('span', {
          className: 'mail-item-time',
          textContent: runTime(draft.updatedAt),
        }),
      ),
      el('span', {
        className: 'mail-item-subject',
        textContent: subjectLine(draft.subject),
      }),
      ...(draft.writtenBy
        ? [
            el(
              'span',
              { className: 'mail-item-chips' },
              el('span', {
                className: 'mail-chip',
                textContent: `By ${draft.writtenBy}`,
              }),
            ),
          ]
        : []),
    );
    button.dataset['draftId'] = draft.id;
    button.setAttribute('aria-label', draftLabel(draft));
    button.setAttribute('aria-current', String(draft.id === last.openId));
    button.addEventListener('click', () => open(draft));
    return el('li', {}, button);
  }

  function draw(): void {
    if (guard.held()) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'draftId'
    ];
    element.hidden = last.drafts.length === 0;
    list.replaceChildren(...last.drafts.map(row));
    if (focused === undefined) return;
    const again = list.querySelector<HTMLElement>(
      `[data-draft-id="${CSS.escape(focused)}"]`,
    );
    // The draft went (sent or discarded elsewhere): keep the keyboard near.
    const near = again ?? list.querySelector<HTMLElement>('button');
    if (near) near.focus();
    else away();
  }

  return {
    element,
    render(drafts, openId) {
      last = { drafts, openId };
      draw();
    },
  };
}
