import type { MailDraft } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { LatestAnswer } from '../latest-answer.ts';
import type { MailActions, MailLayout } from './layout.ts';

/** The parts of the Mail view's state that drafts change. */
export interface DraftState {
  drafts: MailDraft[];
  openId: number | undefined;
  composing: boolean;
  focusCompose: boolean;
}

/**
 * New mail kept as drafts in the Mail view: the list above the inbox,
 * which follows the host's `mail.changed` events, and opening one in the
 * new mail box in place of the open message.
 */
export function draftActions({
  api,
  state,
  answers,
  render,
  layout,
}: {
  api: Pick<AriadneBridge, 'call'>;
  state: DraftState;
  answers: { message: LatestAnswer; drafts: LatestAnswer };
  render(): void;
  layout(): MailLayout;
}) {
  async function loadDrafts(): Promise<void> {
    const asked = answers.drafts.ask();
    const next = await api.call('mail.drafts');
    if (asked.stale()) return;
    state.drafts = next;
    render();
  }

  function openDraft(draft: MailDraft): void {
    answers.message.drop();
    state.openId = undefined;
    // Saves a reply being typed, as closing the message always does.
    layout().reader.show({ kind: 'none' });
    layout().compose.load(draft);
    state.composing = true;
    state.focusCompose = true;
    render();
  }

  return {
    loadDrafts,
    /** What the layout's parts call. */
    actions: {
      openDraft,
      saveNewDraft: (draft: Parameters<MailActions['saveNewDraft']>[0]) =>
        api.call('mail.saveNewDraft', draft),
      deleteDraft: (id: string) => api.call('mail.deleteDraft', { id }),
    },
    /** Opens kept draft `id`, as a link from the assistant does. */
    async openDraftById(id: string): Promise<void> {
      await loadDrafts();
      const draft = state.drafts.find((each) => each.id === id);
      if (draft) openDraft(draft);
      else layout().note.textContent = 'That draft was sent or discarded.';
    },
  };
}

/** The drafts above the inbox, the one in the new mail box marked. */
export function drawDrafts(
  layout: MailLayout,
  state: DraftState,
  inbox: boolean,
): void {
  layout.drafts.render(
    inbox ? state.drafts : [],
    state.composing ? layout.compose.draftId() : undefined,
  );
}
