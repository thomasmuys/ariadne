import type { MailMoveTo, MailSummary } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el, isTextField } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { didAction } from '../tips/actions.ts';
import type { MailLayout } from './layout.ts';
import { subjectLine } from './sender.ts';

/** What the user can do to a message from the list or the reader. */
export type MailAct = MailMoveTo | 'unread';

/** The keys that act on a message, as the Ctrl+/ sheet lists them. */
export const MAIL_KEYS: Record<string, MailAct> = {
  e: 'archive',
  Delete: 'trash',
  u: 'unread',
};

/**
 * What a key press in the inbox or the reader does, or undefined. Keys
 * typed in a field, or held with Ctrl, Alt or Cmd, are left alone.
 */
export function mailKeyAct(event: KeyboardEvent): MailAct | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const target = event.target as HTMLElement | null;
  if (isTextField(target) || target?.isContentEditable) return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return Object.hasOwn(MAIL_KEYS, key) ? MAIL_KEYS[key] : undefined;
}

/** E, Delete and U act on the focused row in `area`, else on the open message. */
export function listenForMailKeys(
  area: HTMLElement,
  act: (act: MailAct, id: number) => void,
  openId: () => number | undefined,
): void {
  area.addEventListener('keydown', (event) => {
    const kind = mailKeyAct(event);
    if (!kind) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-mail-id]',
    );
    const id = row ? Number(row.dataset['mailId']) : openId();
    if (id === undefined) return;
    event.preventDefault();
    didAction('mail-key-used');
    act(kind, id);
  });
}

/** The message the list moves to when `id` goes: the one below, else above. */
export function nextAfter(
  messages: readonly MailSummary[],
  id: number,
): number | undefined {
  const at = messages.findIndex((message) => message.id === id);
  if (at === -1) return undefined;
  return (messages[at + 1] ?? messages[at - 1])?.id;
}

/** What the undo bar says after a move. */
export function movedText(
  to: MailMoveTo,
  folder: string,
  subject: string,
): string {
  const what = `“${subjectLine(subject)}”`;
  return to === 'archive' ? `Archived ${what}.` : `Moved ${what} to ${folder}.`;
}

/** How long the bar offers Undo. */
export const UNDO_BAR_MS = 8000;

export interface UndoBar {
  readonly element: HTMLElement;
  /** Says what moved and offers Undo for a few seconds. */
  show(text: string, undo: () => void): void;
  /** Says something with no Undo, such as a failed undo. */
  say(text: string): void;
  hide(): void;
}

/** The short notice under the inbox that offers Undo after a move. */
export function createUndoBar(): UndoBar {
  const text = el('span', { className: 'mail-undo-text' });
  let undo: (() => void) | undefined;
  const undoButton = button(
    'Undo',
    () => {
      const run = undo;
      hide();
      run?.();
    },
    { className: 'quiet small' },
  );
  const element = el(
    'div',
    { className: 'mail-undo', hidden: true },
    text,
    undoButton,
  );
  element.setAttribute('role', 'status');
  let timer: ReturnType<typeof setTimeout> | undefined;

  function hide(): void {
    clearTimeout(timer);
    // Keep the keyboard in the view when the focused Undo goes away.
    if (element.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
    element.hidden = true;
    undo = undefined;
  }

  function open(words: string, action: (() => void) | undefined): void {
    clearTimeout(timer);
    text.textContent = words;
    undo = action;
    undoButton.hidden = action === undefined;
    element.hidden = false;
    // Stays while the pointer or keyboard is on it, so Undo can't vanish
    // under a press.
    const later = () => {
      if (element.matches(':hover, :focus-within')) {
        timer = setTimeout(later, 1000);
        return;
      }
      hide();
    };
    timer = setTimeout(later, UNDO_BAR_MS);
  }

  return {
    element,
    show: (words, action) => open(words, action),
    say: (words) => open(words, undefined),
    hide,
  };
}

/** What the acts need from the Mail view. */
export interface MessageActsOptions {
  api: Pick<AriadneBridge, 'call'>;
  /**
   * The view's state: what is listed and open, whether it shows, messages
   * opened here (kept seen over older list answers) and messages being
   * moved out (kept out of any list answer meanwhile).
   */
  state: {
    visible: boolean;
    messages: MailSummary[];
    openId: number | undefined;
    seenHere: Set<number>;
    leaving: Set<number>;
  };
  open(id: number): void;
  render(): void;
  loadList(): Promise<void>;
  layout(): MailLayout;
  onError(error: unknown): void;
}

/**
 * Archive, delete and mark unread, as the view does them: the list
 * changes at once and the host follows. A moved message leaves the list and
 * the next one takes its place (opened if it was open, focused if the
 * keyboard was in the list or reader); the bar under the list offers Undo
 * once the server moved it. A refusal puts the list back as the host has it.
 */
export function createMessageActs(
  options: MessageActsOptions,
): (act: MailAct, id: number) => void {
  const { api, state, render, onError } = options;
  const { seenHere, leaving } = state;
  const reload = () => void options.loadList().catch(onError);

  function markUnread(id: number): void {
    seenHere.delete(id);
    state.messages = state.messages.map((m) =>
      m.id === id ? { ...m, seen: false } : m,
    );
    render();
    api.call('mail.markUnread', { id }).catch((error: unknown) => {
      onError(error);
      reload();
    });
  }

  /** Takes a moved message back, and opens it again. */
  function undo(id: number): void {
    api.call('mail.undoMove', { id }).then(
      async (back) => {
        if (!state.visible) return;
        await options.loadList();
        if (back.id !== null && state.messages.some((m) => m.id === back.id))
          options.open(back.id);
      },
      (error: unknown) => options.layout().undo.say(errorText(error)),
    );
  }

  function move(to: MailMoveTo, id: number): void {
    const layout = options.layout();
    const message = state.messages.find((m) => m.id === id);
    if (!message || leaving.has(id)) return;
    const next = nextAfter(state.messages, id);
    const hadKeyboard = layout.columns.contains(document.activeElement);
    leaving.add(id);
    state.messages = state.messages.filter((m) => m.id !== id);
    if (state.openId === id) {
      if (next === undefined) {
        state.openId = undefined;
        layout.reader.show({ kind: 'none' });
      } else options.open(next);
    }
    render();
    if (hadKeyboard && next !== undefined) layout.list.focus(next);
    api.call('mail.move', { id, to }).then(
      ({ folder }) => {
        leaving.delete(id);
        if (!state.visible) return;
        // Over any list answer asked for before the host took it out.
        reload();
        layout.undo.show(movedText(to, folder, message.subject), () =>
          undo(id),
        );
      },
      (error: unknown) => {
        leaving.delete(id);
        onError(error);
        reload();
      },
    );
  }

  return (act, id) => {
    if (act === 'unread') markUnread(id);
    else move(act, id);
  };
}
