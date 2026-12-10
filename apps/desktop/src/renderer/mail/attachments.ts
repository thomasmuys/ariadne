import {
  attachmentFits,
  MAX_MAIL_ATTACHMENT_BYTES,
  type MailMessage,
} from '@ariadne/contracts';
import type { NamedAttachment } from '../../mail/channels.ts';
import { drawTargets, nextTarget, targetKey } from '../browser/clip-dom.ts';
import { pageName, type ClipTarget } from '../browser/clip-targets.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { isBusy, setBusy } from './busy.ts';

/** What the reader's attachments ask of the Mail view. */
export interface AttachmentActions {
  openAttachment(attachment: NamedAttachment): Promise<void>;
  /** Resolves to false when the user cancelled choosing where. */
  saveAttachment(attachment: NamedAttachment): Promise<boolean>;
  /** The pages an attachment can go to for what was typed, best first. */
  pageTargets(query: string): ClipTarget[];
  /** Adds it to the page, making the page first when it is new; its id. */
  attachToPage(
    attachment: NamedAttachment,
    target: ClipTarget,
  ): Promise<string>;
  openPage(id: string): void;
}

/** A size in the units people read. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

let finders = 0;

/** What the attachments say after an action, with a button to follow it. */
function createStatus(): {
  element: HTMLElement;
  say(text: string, follow?: HTMLButtonElement): void;
} {
  const element = el('p', { className: 'mail-made', hidden: true });
  element.setAttribute('role', 'status');
  return {
    element,
    say(text, follow) {
      element.replaceChildren(text, ...(follow ? [' ', follow] : []));
      element.hidden = !text;
    },
  };
}

/**
 * The field that finds the page an attachment goes to, as clipping does:
 * the best page is chosen as soon as it shows, arrows choose another and
 * Enter or a click adds the attachment there. Escape puts it away.
 */
function createPageFinder(
  actions: AttachmentActions,
  add: (attachment: NamedAttachment, target: ClipTarget) => void,
): {
  element: HTMLElement;
  show(attachment: NamedAttachment, from: HTMLButtonElement): void;
} {
  const id = `mail-attach-${++finders}`;
  const find = el('input', {
    id: `${id}-find`,
    type: 'search',
    className: 'field',
    placeholder: 'Find a page, or name a new one',
    autocomplete: 'off',
    spellcheck: false,
  });
  const list = el('ul', { id: `${id}-pages`, className: 'clip-pages' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Pages');
  find.setAttribute('role', 'combobox');
  find.setAttribute('aria-autocomplete', 'list');
  find.setAttribute('aria-controls', list.id);
  const label = el('label', { className: 'mail-meta', htmlFor: find.id });
  const element = el(
    'div',
    { className: 'mail-attach-to', hidden: true },
    label,
    find,
    list,
  );
  let attachment: NamedAttachment | undefined;
  let opener: HTMLButtonElement | undefined;
  let targets: ClipTarget[] = [];
  let chosen: string | undefined;

  const pick = (key: string | undefined) => {
    const target = targets.find((each) => targetKey(each) === key);
    if (!attachment || !target) return;
    const going = attachment;
    hide();
    add(going, target);
  };
  function draw(): void {
    targets = actions.pageTargets(find.value);
    if (!targets.some((target) => targetKey(target) === chosen))
      chosen = targets[0] && targetKey(targets[0]);
    drawTargets({ find, list }, targets, chosen, pick);
    find.setAttribute('aria-expanded', String(targets.length > 0));
  }
  function hide(): void {
    const wasIn = element.contains(document.activeElement);
    element.hidden = true;
    attachment = undefined;
    if (wasIn) opener?.focus();
  }
  find.addEventListener('input', draw);
  find.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      chosen = nextTarget(targets, chosen, event.key === 'ArrowDown' ? 1 : -1);
      draw();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // What is typed now, not a list drawn before the last key.
      draw();
      pick(chosen);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  });
  return {
    element,
    show(next, from) {
      attachment = next;
      opener = from;
      label.textContent = `Add ${next.name} to`;
      find.value = '';
      chosen = undefined;
      element.hidden = false;
      draw();
      find.focus();
    },
  };
}

/** One attachment: its name and size, and what can be done with it. */
function attachmentRow(
  attachment: NamedAttachment,
  size: number,
  run: {
    open(attachment: NamedAttachment, from: HTMLButtonElement): void;
    save(attachment: NamedAttachment, from: HTMLButtonElement): void;
    addTo(attachment: NamedAttachment, from: HTMLButtonElement): void;
  },
): HTMLLIElement {
  const { name } = attachment;
  const fits = attachmentFits(size);
  const action = (
    text: string,
    title: string,
    work: (attachment: NamedAttachment, from: HTMLButtonElement) => void,
  ) => {
    const pressed: HTMLButtonElement = button(
      text,
      () => {
        if (fits && !isBusy(pressed)) work(attachment, pressed);
      },
      { className: 'quiet small', title: fits ? title : tooLarge(size) },
    );
    pressed.setAttribute('aria-label', `${text.replace('…', '')} ${name}`);
    // Not `disabled`: the button keeps its tab stop and tells why.
    if (!fits) pressed.setAttribute('aria-disabled', 'true');
    return pressed;
  };
  const row = el(
    'li',
    { className: 'mail-attachment' },
    el('span', { className: 'mail-attachment-name', textContent: name }),
    el('span', {
      className: 'mail-attachment-size',
      textContent: fits
        ? sizeText(size)
        : `${sizeText(size)}, ${size === 0 ? 'empty' : 'too large'}`,
    }),
    el(
      'span',
      { className: 'mail-attachment-actions' },
      action('Open', 'Open it with its app', run.open),
      action('Save…', 'Save a copy where you choose', run.save),
      action('Add to page…', 'Put it in a page as a file', run.addTo),
    ),
  );
  if (!fits) row.dataset.unfit = '';
  return row;
}

function tooLarge(size: number): string {
  if (size === 0) return 'This attachment is empty.';
  return `Larger than ${sizeText(MAX_MAIL_ATTACHMENT_BYTES)}, the most Ariadne fetches.`;
}

/**
 * A message's attachments as a list of files, each with Open, Save… and
 * Add to page…. Nothing is fetched until one of those is pressed. Undefined
 * when the message has none.
 */
export function createAttachmentList(
  message: MailMessage,
  actions: AttachmentActions,
): HTMLElement | undefined {
  if (message.attachments.length === 0) return undefined;
  const status = createStatus();
  const busyWhile = (from: HTMLButtonElement, work: Promise<unknown>) => {
    setBusy(from, true);
    void work.finally(() => setBusy(from, false));
  };
  const failed = (error: unknown) => status.say(errorText(error));
  const finder = createPageFinder(actions, (attachment, target) => {
    status.say(`Adding ${attachment.name}…`);
    actions.attachToPage(attachment, target).then((pageId) => {
      const open = button('Open page', () => actions.openPage(pageId), {
        className: 'quiet small',
      });
      status.say(
        `Added ${attachment.name} to “${pageName(target.title)}”.`,
        open,
      );
    }, failed);
  });
  const run = {
    open(attachment: NamedAttachment, from: HTMLButtonElement) {
      status.say(`Opening ${attachment.name}…`);
      busyWhile(
        from,
        actions.openAttachment(attachment).then(() => status.say(''), failed),
      );
    },
    save(attachment: NamedAttachment, from: HTMLButtonElement) {
      busyWhile(
        from,
        actions.saveAttachment(attachment).then((saved) => {
          status.say(saved ? `Saved ${attachment.name}.` : '');
        }, failed),
      );
    },
    addTo: (attachment: NamedAttachment, from: HTMLButtonElement) =>
      finder.show(attachment, from),
  };
  const list = el(
    'ul',
    { className: 'mail-attachments' },
    ...message.attachments.map(({ name, size }, index) =>
      attachmentRow({ id: message.id, index, name }, size, run),
    ),
  );
  list.setAttribute('aria-label', 'Attachments');
  // The reader read only the start of a large message: files past it are
  // missing, and the last one listed may be cut short.
  const partial = message.truncated
    ? [
        el('p', {
          className: 'mail-note',
          textContent:
            'More files may be attached than this list shows, and the last size may be too small.',
        }),
      ]
    : [];
  return el(
    'div',
    { className: 'mail-attachment-area' },
    list,
    ...partial,
    finder.element,
    status.element,
  );
}
