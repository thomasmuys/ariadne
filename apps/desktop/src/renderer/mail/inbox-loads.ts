import type { MailStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { LatestAnswer } from '../latest-answer.ts';
import type { MailLayout } from './layout.ts';
import type { MailState } from './mail-view.ts';

/**
 * Loading the account's status and the shown folder's list into the Mail view, and
 * taking a newer status from the host. Each has its own `latestAnswer`, so
 * an older answer never lands over a newer one.
 */
export function inboxLoads({
  api,
  state,
  answers,
  layout,
  render,
  changed,
  onError,
}: {
  api: Pick<AriadneBridge, 'call'>;
  state: MailState;
  answers: { status: LatestAnswer; list: LatestAnswer };
  layout(): MailLayout;
  render(): void;
  /** The inbox may have changed: what else follows it loads again. */
  changed(): void;
  onError(error: unknown): void;
}) {
  async function loadList(): Promise<void> {
    const asked = answers.list.ask();
    const { folder } = state;
    const next =
      folder === 'scheduled'
        ? []
        : folder === 'snoozed'
          ? await api.call('mail.snoozed')
          : await api.call(
              'mail.list',
              folder === 'inbox' ? undefined : { folder },
            );
    if (asked.stale() || state.folder !== folder) return;
    if (folder === 'snoozed') state.snoozed = next;
    const listed = next.filter((m) => !state.leaving.has(m.id));
    state.messages = state.marks.apply(listed, asked.order);
    if (!next.some((message) => message.id === state.openId)) {
      state.openId = undefined;
      layout().reader.show({ kind: 'none' });
    }
    render();
  }

  function apply(next: MailStatus): void {
    answers.status.drop();
    if (!state.visible) return;
    const wasLoading = state.status?.loading;
    state.status = next;
    render();
    // Progress alone changes nothing kept: the list waits for the end.
    if (next.loading && wasLoading) return;
    void loadList().catch(onError);
    changed();
  }

  return {
    apply,
    loadList,
    async loadStatus(): Promise<void> {
      const asked = answers.status.ask();
      const next = await api.call('mail.status');
      if (asked.stale()) return;
      state.status = next;
      render();
    },
    /** Checks for new mail; an answer older than another status is dropped. */
    async sync(): Promise<void> {
      const asked = answers.status.ask();
      const next = await api.call('mail.sync');
      if (!asked.stale()) apply(next);
    },
  };
}
