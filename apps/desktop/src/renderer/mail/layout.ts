import type { MailLogin } from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { createEmptyState, type EmptyState } from '../empty-state.ts';
import { createViewHead } from '../view-head.ts';
import { createConnectForm, type ConnectForm } from './connect-form.ts';
import { createInboxList, type InboxList } from './inbox-list.ts';
import { createReader, type Reader, type ReaderActions } from './reader.ts';

/** What the user can do in the Mail view, for its parts to call. */
export interface MailActions extends ReaderActions {
  check(): void;
  disconnect(): void;
  connect(login: MailLogin): Promise<void>;
  /** Shows the connect form again over a failing account, or hides it. */
  reconnect(shown: boolean): void;
  open(id: number): void;
}

export interface MailLayout {
  title: HTMLHeadingElement;
  word: HTMLElement;
  accountButtons: HTMLButtonElement[];
  loading: HTMLElement;
  connectArea: HTMLElement;
  cancel: HTMLButtonElement;
  form: ConnectForm;
  problem: HTMLElement;
  problemText: HTMLElement;
  columns: HTMLElement;
  list: InboxList;
  empty: EmptyState;
  reader: Reader;
}

function headParts(actions: MailActions) {
  const word = el('span', { className: 'mail-status' });
  word.setAttribute('role', 'status');
  const check = button('Check now', () => actions.check(), {
    className: 'quiet small',
  });
  const disconnect = button('Disconnect', () => undefined, {
    className: 'quiet small danger',
  });
  armOnce(disconnect, {
    armedText: 'Disconnect?',
    armedLabel: 'Disconnect, press again to forget this account in Ariadne',
    onConfirm: () => actions.disconnect(),
  });
  const head = createViewHead(word, check, disconnect);
  head.title.textContent = 'Mail';
  return { head, word, accountButtons: [check, disconnect] };
}

/**
 * Builds the Mail view in `root`: a header with the account's actions, the
 * connect form, and the inbox beside the open message.
 */
export function createMailLayout(
  root: HTMLElement,
  actions: MailActions,
): MailLayout {
  const { head, word, accountButtons } = headParts(actions);
  const form = createConnectForm({ connect: actions.connect });
  const cancel = button('Cancel', () => actions.reconnect(false));
  const problemText = el('span');
  const problem = el(
    'div',
    { className: 'mail-problem', hidden: true },
    problemText,
    button(
      'Connect again',
      () => {
        actions.reconnect(true);
        form.focus();
      },
      { className: 'small' },
    ),
  );
  problem.setAttribute('role', 'alert');
  const list = createInboxList({ area: root, open: actions.open });
  const empty = createEmptyState({
    text: 'Your inbox is empty. New mail shows here.',
    compact: true,
    hidden: true,
  });
  list.element.append(empty.element);
  const reader = createReader(actions);
  reader.show({ kind: 'none' });
  const columns = el(
    'div',
    { className: 'mail-columns' },
    list.element,
    reader.element,
  );
  const loading = el('p', {
    className: 'mail-placeholder',
    textContent: 'Loading…',
  });
  const connectArea = el(
    'div',
    { className: 'mail-connect-area' },
    form.element,
    cancel,
  );
  root.replaceChildren(head.element, loading, connectArea, problem, columns);
  return {
    title: head.title,
    word,
    accountButtons,
    loading,
    connectArea,
    cancel,
    form,
    problem,
    problemText,
    columns,
    list,
    empty,
    reader,
  };
}
