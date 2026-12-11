import type { MailStatus, MailTriageResult, Page } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { clipTargets } from '../browser/clip-targets.ts';
import { errorText } from '../error-text.ts';
import type { AttachmentActions } from './attachments.ts';
import type { MailActions, MailLayout } from './layout.ts';
import type { MailState, MailViewOptions } from './mail-view.ts';

/**
 * Opening, saving and adding attachments to a page. Pages made here wait
 * in `made` until the sidebar's list has them.
 */
export function attachmentActions(
  api: MailViewOptions['api'],
  options: Pick<
    MailViewOptions,
    'pages' | 'project' | 'onPageCreated' | 'openPage'
  >,
): AttachmentActions {
  let made: Page[] = [];
  return {
    openAttachment: (attachment) => api.openMailAttachment(attachment),
    saveAttachment: (attachment) => api.saveMailAttachment(attachment),
    pageTargets(query) {
      const pages = options.pages();
      made = made.filter((page) => !pages.some((each) => each.id === page.id));
      return clipTargets([...pages, ...made], query, []);
    },
    async attachToPage({ id, index }, target) {
      let pageId: string;
      if (target.kind === 'page') pageId = target.id;
      else {
        const page = await api.call('pages.create', {
          title: target.title,
          projectId: options.project() ?? null,
        });
        made.push(page);
        options.onPageCreated();
        pageId = page.id;
      }
      try {
        await api.call('mail.attachToPage', { id, index, pageId });
      } catch (error) {
        // The page stays: say so, so it isn't a surprise in the sidebar.
        if (target.kind === 'page') throw error;
        throw new Error(
          `Made “${target.title}”, but the file could not be added: ${errorText(error)}`,
          { cause: error },
        );
      }
      return pageId;
    },
    openPage: (id) => options.openPage(id),
  };
}

/**
 * Connecting and forgetting the account, which main does for the view, and
 * showing the connect form again over a failing account.
 */
export function accountActions(
  api: MailViewOptions['api'],
  {
    state,
    apply,
    render,
    form,
    onError,
  }: {
    state: MailState;
    apply(next: MailStatus): void;
    render(): void;
    form(): MailLayout['form'];
    onError(error: unknown): void;
  },
): Pick<
  MailActions,
  | 'connect'
  | 'signInWithMicrosoft'
  | 'cancelMicrosoft'
  | 'disconnect'
  | 'reconnect'
> {
  const connected = (next: MailStatus) => {
    state.reconnecting = false;
    apply(next);
  };
  return {
    connect: async (login) => connected(await api.connectMail(login)),
    signInWithMicrosoft: async () => connected(await api.signInWithMicrosoft()),
    cancelMicrosoft: () => api.cancelMicrosoftSignIn(),
    disconnect: () =>
      void api.disconnectMail().then((next) => {
        state.messages = [];
        state.folders = [];
        state.folder = 'inbox';
        apply(next);
      }, onError),
    reconnect: (shown) => {
      if (!shown) form().cancel();
      state.reconnecting = shown;
      render();
    },
  };
}

/** What to tell the user after a press of Triage. */
function triageOutcome({ triaged, skipped, error }: MailTriageResult): string {
  const parts = [
    triaged === 0 && !error && skipped === 0
      ? 'No unread mail to triage.'
      : `Triaged ${triaged} ${triaged === 1 ? 'message' : 'messages'}.`,
    skipped > 0 ? `${skipped} could not be read; try again later.` : '',
    error ?? '',
  ];
  return parts.filter(Boolean).join(' ');
}

/**
 * What the user does with messages: tasks, triage and replies, the last two
 * with the model chosen at the time.
 */
export function messageActions(
  api: Pick<AriadneBridge, 'call'>,
  { aiChoice, openTask }: Pick<MailViewOptions, 'aiChoice' | 'openTask'>,
): Pick<
  MailActions,
  | 'makeTask'
  | 'openTask'
  | 'triage'
  | 'writeDraft'
  | 'reply'
  | 'saveDraft'
  | 'send'
  | 'sendNew'
  | 'scheduleReply'
  | 'scheduleNew'
> {
  return {
    makeTask: (message) => api.call('mail.makeTask', { id: message.id }),
    openTask,
    triage: () =>
      api
        .call('mail.triage', { ai: aiChoice() })
        .then(triageOutcome, errorText),
    writeDraft: (id) => api.call('mail.writeDraft', { id, ai: aiChoice() }),
    reply: (id, kind) => api.call('mail.reply', { id, kind }),
    saveDraft: (id, draft, head) =>
      api.call('mail.saveDraft', { id, draft, head }),
    send: (asked) => api.call('mail.send', asked),
    sendNew: (draft) => api.call('mail.sendNew', draft),
    scheduleReply: (mail, sendAt) =>
      api.call('mail.scheduleReply', { mail, sendAt }),
    scheduleNew: (mail, sendAt) =>
      api.call('mail.scheduleNew', { mail, sendAt }),
  };
}
