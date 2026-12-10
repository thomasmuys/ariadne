import { mailUrl, type MailMessage } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import {
  createReplyBox,
  type ReplyActions,
  type ReplyBox,
} from './reply-box.ts';
import { didAction } from '../tips/actions.ts';
import type { MailAct } from './message-moves.ts';
import { senderLine, subjectLine } from './sender.ts';

export interface ReaderActions extends ReplyActions {
  makeTask(message: MailMessage): Promise<{ taskId: string; key: string }>;
  /** Archives, deletes or marks the message unread. */
  act(act: MailAct, id: number): void;
  openTask(taskId: string): void;
  onError(error: unknown): void;
}

export interface Reader {
  readonly element: HTMLElement;
  /** Nothing open, a message loading, one that failed, or one open. */
  show(
    view:
      | { kind: 'none' }
      | { kind: 'loading' }
      | { kind: 'error'; text: string }
      | { kind: 'message'; message: MailMessage },
  ): void;
  /** Saves the reply being typed, before the view hides. */
  flush(): void;
}

function fullDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** What the reader shows of the open message, and how to show it again. */
interface Shown {
  message: MailMessage;
  /** The user asked for pictures from the web. */
  images: boolean;
  /** The user asked for the text instead of the formatted message. */
  asText: boolean;
  element: HTMLElement;
  drawBody(): void;
}

function frameFor(message: MailMessage, images: boolean): HTMLIFrameElement {
  const frame = el('iframe', {
    className: 'mail-frame',
    src: mailUrl(message.id, images),
    title: `Message: ${subjectLine(message.subject)}`,
  });
  // No scripts, forms, popups or same origin: the frame can only show.
  frame.setAttribute('sandbox', '');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  return frame;
}

function taskButton(
  message: MailMessage,
  actions: ReaderActions,
  made: HTMLElement,
): HTMLButtonElement {
  const task = button(
    'Make task',
    () => {
      if (task.getAttribute('aria-disabled') === 'true') return;
      task.setAttribute('aria-disabled', 'true');
      actions
        .makeTask(message)
        .then(({ taskId, key }) => {
          made.replaceChildren(
            `Made ${key}. `,
            button(`Open ${key}`, () => actions.openTask(taskId), {
              className: 'quiet small',
            }),
          );
          made.hidden = false;
        })
        .catch(actions.onError)
        .finally(() => task.removeAttribute('aria-disabled'));
    },
    { className: 'quiet small' },
  );
  return task;
}

/** Archive, Delete and Mark unread, each with its key in the tooltip. */
function moveButtons(
  message: MailMessage,
  actions: ReaderActions,
): HTMLButtonElement[] {
  const make = (text: string, act: MailAct, title: string) =>
    button(
      text,
      () => {
        didAction('mail-button-used');
        actions.act(act, message.id);
      },
      {
        className: 'quiet small',
        title,
      },
    );
  return [
    make('Archive', 'archive', 'Move it to the account’s archive (E)'),
    make('Delete', 'trash', 'Move it to the account’s Trash (Delete)'),
    make('Mark unread', 'unread', 'Mark it unread here and on the server (U)'),
  ];
}

/** Switches between the formatted message and its text, and loads pictures. */
function formatButtons(shown: Shown): HTMLButtonElement[] {
  const label = () => (shown.asText ? 'Show formatted' : 'Show as text');
  const toggle = button(
    label(),
    () => {
      shown.asText = !shown.asText;
      toggle.textContent = label();
      shown.drawBody();
    },
    { className: 'quiet small' },
  );
  if (!shown.message.remoteImages || shown.images) return [toggle];
  const load = button(
    'Show images',
    () => {
      shown.images = true;
      shown.asText = false;
      toggle.textContent = label();
      shown.element.querySelector('.mail-images-note')?.remove();
      // Keep the keyboard in the row once the button goes.
      toggle.focus();
      load.remove();
      shown.drawBody();
    },
    {
      className: 'quiet small',
      title:
        'Load this message’s pictures from the web. The sender can see that you opened it.',
    },
  );
  return [toggle, load];
}

function notes(shown: Shown): HTMLElement[] {
  const { message } = shown;
  const found: HTMLElement[] = [];
  const note = (className: string, textContent: string) =>
    found.push(el('p', { className, textContent }));
  if (message.html !== null && message.remoteImages && !shown.images)
    note(
      'mail-note mail-images-note',
      'Pictures from the web are hidden, so the sender can’t tell you opened this.',
    );
  if (message.truncated)
    note('mail-note', 'This message is too large to show in full.');
  if (message.attachments.length > 0)
    note(
      'mail-meta',
      `Attachments: ${message.attachments
        .map((file) => `${file.name} (${size(file.size)})`)
        .join(', ')}`,
    );
  return found;
}

function messageHead(
  shown: Shown,
  actions: ReaderActions,
  reply: ReplyBox,
): HTMLElement {
  const { message } = shown;
  const made = el('p', { className: 'mail-made', hidden: true });
  made.setAttribute('role', 'status');
  const tools = el(
    'div',
    { className: 'mail-tools' },
    ...reply.starters,
    taskButton(message, actions, made),
    ...moveButtons(message, actions),
    ...(message.html === null ? [] : formatButtons(shown)),
  );
  const meta = (textContent: string) =>
    el('p', { className: 'mail-meta', textContent });
  return el(
    'header',
    { className: 'mail-pane-head' },
    el('h2', {
      className: 'mail-subject',
      textContent: subjectLine(message.subject),
    }),
    meta(`From ${senderLine(message.from)}`),
    ...(message.to ? [meta(`To ${message.to}`)] : []),
    meta(fullDate(message.date)),
    tools,
    made,
    ...notes(shown),
    reply.element,
  );
}

function placeholder(text: string, role?: string): HTMLElement {
  const p = el('p', { className: 'mail-placeholder', textContent: text });
  if (role) p.setAttribute('role', role);
  return p;
}

/**
 * The open message: its subject, who sent it, and its body. HTML shows in a
 * sandboxed frame served by the app, with remote images held back until the
 * user asks; text shows as text. Nothing from the message is ever written
 * into this window as HTML.
 */
export function createReader(actions: ReaderActions): Reader {
  const element = el('section', { className: 'mail-pane' });
  element.setAttribute('aria-label', 'Message');
  const body = el('div', { className: 'mail-body' });
  let shown: Shown | undefined;
  let reply: ReplyBox | undefined;

  function drawBody(): void {
    if (!shown) return;
    const { message } = shown;
    // A new frame each time: one whose `src` changes may not load again
    // after an error page (lessons, PR for #351).
    body.replaceChildren(
      message.html === null || shown.asText
        ? el('pre', {
            className: 'mail-text',
            textContent: message.text || '(This message has no text.)',
          })
        : frameFor(message, shown.images),
    );
  }

  return {
    element,
    flush: () => reply?.flush(),
    show(view) {
      // Keeps what was typed into the reply of the message going away.
      reply?.dispose();
      reply = undefined;
      if (view.kind !== 'message') {
        shown = undefined;
        element.replaceChildren(
          view.kind === 'none'
            ? placeholder('Choose a message to read it.')
            : view.kind === 'loading'
              ? placeholder('Loading…', 'status')
              : placeholder(view.text, 'alert'),
        );
        return;
      }
      shown = {
        message: view.message,
        images: false,
        asText: false,
        element,
        drawBody,
      };
      reply = createReplyBox(view.message, actions);
      element.replaceChildren(messageHead(shown, actions, reply), body);
      drawBody();
    },
  };
}
