import type {
  MailFolderInfo,
  MailMoved,
  MailMoveTarget,
  MailConversationSummary,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el, isTextField } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { didAction } from '../tips/actions.ts';
import type { MailLayout } from './layout.ts';
import { subjectLine } from './sender.ts';
import type { ReadMarks } from './read-marks.ts';

/**
 * What the user can do to a message from the list or the reader: move it,
 * open Move to… or Snooze for it, or mark it unread.
 */
export type MailAct =
  MailMoveTarget | 'move' | 'snooze' | 'unread' | 'unsubscribe';

/** The keys that act on a message, as the Ctrl+/ sheet lists them. */
const MAIL_KEYS: Record<string, MailAct> = {
  e: 'archive',
  Delete: 'trash',
  v: 'move',
  h: 'snooze',
  u: 'unread',
};

/**
 * What a key press in the inbox or the reader does, or undefined. Keys
 * typed in a field, or held with Alt, are left alone; Ctrl or Cmd counts
 * only with U, which unsubscribes.
 */
export function mailKeyAct(event: KeyboardEvent): MailAct | undefined {
  if (event.altKey) return undefined;
  const target = event.target as HTMLElement | null;
  if (isTextField(target) || target?.isContentEditable) return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey)
    return key === 'u' && !event.shiftKey ? 'unsubscribe' : undefined;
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
    // A held key would move one message after another.
    if (!kind || event.repeat) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-mail-id]',
    );
    const id = row ? Number(row.dataset['mailId']) : openId();
    if (id === undefined) return;
    event.preventDefault();
    didAction(kind === 'snooze' ? 'mail-snooze-key-used' : 'mail-key-used');
    act(kind, id);
  });
}

/** The message the list moves to when `id` goes: the one below, else above. */
export function nextAfter(
  messages: readonly Pick<MailConversationSummary, 'id'>[],
  id: number,
): number | undefined {
  const at = messages.findIndex((message) => message.id === id);
  if (at === -1) return undefined;
  return (messages[at + 1] ?? messages[at - 1])?.id;
}

/** What the undo bar says after a move; `to` names a folder by its id. */
export function movedText(
  to: MailMoveTarget,
  { folder, moved, left }: Pick<MailMoved, 'folder' | 'moved' | 'left'>,
  subject: string,
  folders: readonly Pick<MailFolderInfo, 'id' | 'name'>[] = [],
): string {
  const count = left > 0 ? ` (${moved} of ${moved + left} messages)` : '';
  const what = `“${subjectLine(subject)}”${count || (moved > 1 ? ` (${moved} messages)` : '')}`;
  const name =
    typeof to === 'object'
      ? (folders.find((each) => each.id === to.folder)?.name ?? folder)
      : folder;
  const done =
    to === 'archive' ? `Archived ${what}.` : `Moved ${what} to ${name}.`;
  return left > 0
    ? `${done} The mail server kept the rest where they were.`
    : done;
}

/** How long the bar offers Undo. */
const UNDO_BAR_MS = 8000;

export interface UndoBar {
  readonly element: HTMLElement;
  /**
   * Says what moved and offers Undo, or the action `label` names, for a
   * few seconds; no button for no `undo`.
   */
  show(text: string, undo?: () => void, label?: string): void;
  /** Puts the keyboard on the bar's button, so a key can answer it. */
  focusAction(): void;
  hide(): void;
}

/**
 * The short notice under the inbox that offers Undo after a move. Screen
 * readers hear it from a status line that is always there, filled once the
 * notice shows. When it goes while it has the keyboard, `returnFocus` puts
 * the keyboard back in the list.
 */
export function createUndoBar(returnFocus: () => void): UndoBar {
  const text = el('span', { className: 'mail-undo-text' });
  const live = el('span', { className: 'visually-hidden' });
  live.setAttribute('role', 'status');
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
  const box = el(
    'div',
    { className: 'mail-undo', hidden: true },
    text,
    undoButton,
  );
  const element = el('div', { className: 'mail-undo-area' }, live, box);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let speak: ReturnType<typeof setTimeout> | undefined;

  function hide(): void {
    clearTimeout(timer);
    clearTimeout(speak);
    const hadFocus = box.contains(document.activeElement);
    box.hidden = true;
    live.textContent = '';
    undo = undefined;
    if (hadFocus) returnFocus();
  }

  function show(words: string, action?: () => void, label = 'Undo'): void {
    clearTimeout(timer);
    clearTimeout(speak);
    text.textContent = words;
    undo = action;
    undoButton.textContent = label;
    undoButton.hidden = action === undefined;
    box.hidden = false;
    // A status line changed in the same moment it appears is often not read.
    live.textContent = '';
    speak = setTimeout(() => (live.textContent = words), 100);
    // Stays while the pointer or keyboard is on it, so Undo can't vanish
    // under a press.
    const later = () => {
      if (box.matches(':hover, :focus-within')) {
        timer = setTimeout(later, 1000);
        return;
      }
      hide();
    };
    timer = setTimeout(later, UNDO_BAR_MS);
  }

  return {
    element,
    show,
    hide,
    focusAction: () => {
      if (!box.hidden && !undoButton.hidden) undoButton.focus();
    },
  };
}

/** What the acts need from the Mail view. */
export interface MessageActsOptions {
  api: Pick<AriadneBridge, 'call'>;
  /**
   * The view's state: what is listed and open, whether it shows, messages
   * opened or marked unread here (kept so over older list answers) and
   * messages being moved out (kept out of any list answer meanwhile).
   */
  state: {
    visible: boolean;
    messages: MailConversationSummary[];
    folders: MailFolderInfo[];
    openId: number | undefined;
    marks: ReadMarks;
    leaving: Set<number>;
    /** Open Move to… or Snooze once the conversation being opened shows. */
    menuWhenOpen: 'move' | 'snooze' | undefined;
  };
  open(id: number): void;
  render(): void;
  loadList(): Promise<void>;
  /** The newest list request's `order`. */
  listOrder(): number;
  layout(): MailLayout;
  onError(error: unknown): void;
  /**
   * Unsubscribes from the list conversation `id` came from; `ask` first
   * asks in the bar, as a key or command does.
   */
  unsubscribe(id: number, ask?: 'ask'): Promise<boolean>;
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
  const { marks, leaving } = state;
  const reload = () => void options.loadList().catch(onError);

  function markUnread(id: number): void {
    const mark = marks.set(id, false);
    state.messages = state.messages.map((m) =>
      m.id === id ? { ...m, seen: false } : m,
    );
    render();
    api.call('mail.markUnread', { id }).then(
      () => marks.confirm(mark, options.listOrder()),
      (error: unknown) => {
        marks.drop(id, mark);
        onError(error);
        reload();
      },
    );
  }

  /** Takes a moved message back, and opens it again. */
  function undo(id: number): void {
    api.call('mail.undoMove', { id }).then(
      async (back) => {
        if (!state.visible) return;
        await options.loadList();
        const id = back.id;
        if (id === null || !state.messages.some((m) => m.id === id)) return;
        options.open(id);
        const layout = options.layout();
        if (layout.columns.contains(document.activeElement))
          layout.list.focus(id);
      },
      (error: unknown) => options.layout().undo.show(errorText(error)),
    );
  }

  function move(to: MailMoveTarget, id: number): void {
    const layout = options.layout();
    const message = takeOut(options, id);
    if (!message) return;
    api.call('mail.move', { id, to }).then(
      (moved) => {
        leaving.delete(id);
        if (!state.visible) return;
        // Over any list answer asked for before the host took it out.
        reload();
        layout.undo.show(
          movedText(to, moved, message.subject, state.folders),
          moved.undoable ? () => undo(id) : undefined,
        );
      },
      (error: unknown) => {
        leaving.delete(id);
        onError(error);
        reload();
      },
    );
  }

  /** Opens Move to… or Snooze for `id`, opening its conversation first. */
  function openMenu(menu: 'move' | 'snooze', id: number): void {
    if (state.openId === id) {
      options.layout().reader.openMenu(menu);
      return;
    }
    state.menuWhenOpen = menu;
    options.open(id);
  }

  return (act, id) => {
    if (act === 'unread') markUnread(id);
    else if (act === 'unsubscribe') void options.unsubscribe(id, 'ask');
    else if (act === 'move' || act === 'snooze') openMenu(act, id);
    else move(act, id);
  };
}

/**
 * Takes a conversation out of the list at once, as it leaves the folder:
 * the next one takes its place, opened if it was open and focused if the
 * keyboard was in the list or reader. Kept out of list answers until the
 * caller drops it from `leaving`. Its row, or undefined when it is not
 * listed or already leaving.
 */
export function takeOut(
  options: Pick<MessageActsOptions, 'state' | 'open' | 'render' | 'layout'>,
  id: number,
): MailConversationSummary | undefined {
  const { state } = options;
  const layout = options.layout();
  const message = state.messages.find((m) => m.id === id);
  if (!message || state.leaving.has(id)) return undefined;
  const next = nextAfter(state.messages, id);
  const hadKeyboard = layout.columns.contains(document.activeElement);
  state.leaving.add(id);
  state.messages = state.messages.filter((m) => m.id !== id);
  if (state.openId === id) {
    if (next === undefined) {
      state.openId = undefined;
      layout.reader.show({ kind: 'none' });
    } else options.open(next);
  }
  options.render();
  if (hadKeyboard && next !== undefined) layout.list.focus(next);
  return message;
}
