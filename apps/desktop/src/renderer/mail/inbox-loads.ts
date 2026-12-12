import type { MailStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { LatestAnswer } from '../latest-answer.ts';
import type { MailLayout } from './layout.ts';
import type { MailState } from './mail-view.ts';
import type { folderLoads } from './folder-loads.ts';
import type { draftActions } from './view-drafts.ts';
import type { laterLoads } from './view-later.ts';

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

/** What the view loads as it shows and after the host comes back. */
interface Loads {
  state: MailState;
  layout: MailLayout;
  loadStatus(): Promise<void>;
  loadList(): Promise<void>;
  sync(): Promise<void>;
  folders: Pick<ReturnType<typeof folderLoads>, 'loadFolders' | 'read'>;
  drafts: Pick<ReturnType<typeof draftActions>, 'loadDrafts'>;
  later: Pick<ReturnType<typeof laterLoads>, 'loadLater'>;
}

/** Loads everything again after the host comes back, if the view shows. */
export async function catchUp(
  loads: Omit<Loads, 'layout' | 'sync'>,
): Promise<void> {
  if (!loads.state.visible) return;
  await Promise.all([
    loads.loadStatus(),
    loads.loadList(),
    loads.drafts.loadDrafts(),
    loads.later.loadLater(),
  ]);
  await loads.folders.loadFolders();
}

/**
 * Loads what Ariadne keeps as the view shows, then checks the server.
 * Settles once the kept mail shows: diagnostics times the view until
 * then, not the check.
 */
export function loadOnShow({
  state,
  layout,
  loadStatus,
  loadList,
  sync,
  folders,
  drafts,
  later,
  onError,
}: Loads & { onError(error: unknown): void }): Promise<void> {
  const loaded = Promise.all([loadStatus(), loadList(), folders.loadFolders()]);
  void drafts.loadDrafts().catch(onError);
  void later.loadLater().catch(onError);
  void loaded
    .then(() => {
      const now = state.status?.state;
      if (now === 'ready' || now === 'error')
        return Promise.all([sync(), folders.read()]);
      if (now === 'none') layout.form.focus();
      return undefined;
    })
    .catch(onError);
  return loaded.then(() => undefined).catch(() => undefined);
}
