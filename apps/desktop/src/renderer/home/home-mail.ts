import type { MailStatus, MailSummary } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { homeSection } from './home-lists.ts';
import { latestAnswer } from '../latest-answer.ts';

/** Most unread messages Home lists. */
export const HOME_MAIL = 3;

/** The unread messages, newest first: how many, and the first few. */
export function unreadMail(
  messages: readonly MailSummary[],
  limit = HOME_MAIL,
): { count: number; newest: MailSummary[] } {
  const unread = messages
    .filter((message) => !message.seen)
    .sort((a, b) => b.date.localeCompare(a.date));
  return { count: unread.length, newest: unread.slice(0, limit) };
}

export interface HomeMailOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens Mail, on a message when given one. */
  openMail(id?: number): void;
  onError(error: unknown): void;
}

export interface HomeMail {
  /** The section; hidden while no mail account is connected. */
  readonly element: HTMLElement;
  /** Loads the inbox and follows it until `hide`. */
  show(): void;
  hide(): void;
}

/** A row for a message: who sent it and its subject. */
function messageItem(
  message: MailSummary,
  open: (id: number) => void,
): HTMLLIElement {
  const item = button('', () => open(message.id), { className: 'home-item' });
  item.dataset.focusKey = `mail:${message.id}`;
  item.append(
    el('span', {
      className: 'home-mail-from',
      textContent: message.from.name || message.from.address,
    }),
    el('span', {
      className: 'home-task-title',
      textContent: message.subject || '(no subject)',
    }),
  );
  return el('li', {}, item);
}

function unreadList(
  messages: readonly MailSummary[],
  open: (id: number) => void,
): HTMLUListElement {
  const list = el(
    'ul',
    { className: 'home-tasks' },
    ...messages.map((message) => messageItem(message, open)),
  );
  list.setAttribute('aria-label', 'Unread mail');
  return list;
}

/**
 * Home's Mail section, while a mail account is connected: how many messages
 * are unread and the newest few, each opening in Mail.
 */
export function createHomeMail({
  api,
  openMail,
  onError,
}: HomeMailOptions): HomeMail {
  const count = el('span', { className: 'home-count' });
  const body = el('div');
  const all = button('Open Mail', () => openMail(), {
    className: 'quiet small home-more',
  });
  const element = homeSection('Mail', body, all);
  element.querySelector('h2')?.append(count);
  element.hidden = true;
  let visible = false;
  /** Hiding drops the load on its way, so an older answer never lands last. */
  const loads = latestAnswer();
  let drawn = '';
  /** The latest answer, drawn once no button is held down. */
  let latest: ReturnType<typeof unreadMail> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = holdWhilePressed(body, () => draw());

  async function load(): Promise<void> {
    const asked = loads.ask();
    const status: MailStatus = await api.call('mail.status');
    if (asked.stale()) return;
    if (!status.account) {
      latest = undefined;
      element.hidden = true;
      return;
    }
    const messages = await api.call('mail.list');
    if (asked.stale()) return;
    latest = unreadMail(messages);
    draw();
  }

  function draw(): void {
    if (!latest || !visible || guard.held()) return;
    const { count: unread, newest } = latest;
    element.hidden = false;
    const key = JSON.stringify([
      unread,
      newest.map((m) => [m.id, m.from, m.subject]),
    ]);
    if (key === drawn) return;
    drawn = key;
    count.textContent = unread > 0 ? ` · ${unread} unread` : '';
    keepingFocus(body, () =>
      body.replaceChildren(
        newest.length > 0
          ? unreadList(newest, openMail)
          : el('p', { className: 'hint', textContent: 'No unread mail.' }),
      ),
    );
  }

  api.onHostEvent((event) => {
    if (event.event !== 'mail.changed' || !visible) return;
    // Triage changes messages in a burst: load once it settles.
    clearTimeout(timer);
    timer = setTimeout(() => void load().catch(onError), 100);
  });

  return {
    element,
    show() {
      visible = true;
      void load().catch(onError);
    },
    hide() {
      visible = false;
      loads.drop();
      clearTimeout(timer);
    },
  };
}
