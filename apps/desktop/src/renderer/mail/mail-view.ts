import type {
  AiChoice,
  MailStatus,
  MailSummary,
  MailTriageResult,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import type { MainAreaView, MainViewPlugin } from '../main-view.ts';
import { lastAiChoice, projectAi } from '../project-ai.ts';
import {
  createMailLayout,
  type MailActions,
  type MailLayout,
} from './layout.ts';
import { mailScreen, statusProblem, statusWord } from './status-line.ts';

export interface MailViewOptions {
  /** The empty `<section>` the view is drawn in. */
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'call'
    | 'onHostEvent'
    | 'connectMail'
    | 'signInWithMicrosoft'
    | 'cancelMicrosoftSignIn'
    | 'disconnectMail'
  >;
  openTask(taskId: string): void;
  /** The model triage and drafts use: the project's, else the last one used. */
  aiChoice(): AiChoice;
  onError(error: unknown): void;
}

/** What to tell the user after a press of Triage. */
export function triageOutcome({
  triaged,
  skipped,
  error,
}: MailTriageResult): string {
  const parts = [
    triaged === 0 && !error && skipped === 0
      ? 'No unread mail to triage.'
      : `Triaged ${triaged} ${triaged === 1 ? 'message' : 'messages'}.`,
    skipped > 0 ? `${skipped} could not be read; try again later.` : '',
    error ?? '',
  ];
  return parts.filter(Boolean).join(' ');
}

/** What the view shows; `draw` puts it on screen. */
interface MailState {
  visible: boolean;
  status: MailStatus | undefined;
  messages: MailSummary[];
  openId: number | undefined;
  reconnecting: boolean;
}

function hiddenState(): MailState {
  return {
    visible: false,
    status: undefined,
    messages: [],
    openId: undefined,
    reconnecting: false,
  };
}

function draw(layout: MailLayout, state: MailState): void {
  const { status, reconnecting, messages } = state;
  const screen = mailScreen(status, reconnecting);
  layout.loading.hidden = screen !== 'loading';
  layout.connectArea.hidden = screen !== 'connect';
  layout.cancel.hidden = !reconnecting;
  layout.columns.hidden = screen !== 'inbox';
  const issue = screen === 'inbox' ? statusProblem(status) : undefined;
  layout.problem.hidden = issue === undefined;
  layout.problemText.textContent = issue ?? '';
  layout.word.textContent = statusWord(status);
  for (const action of layout.accountButtons) action.hidden = !status?.account;
  if (screen === 'connect') layout.form.show(status?.account ?? null);
  layout.list.render(messages, state.openId);
  layout.empty.show(screen === 'inbox' && messages.length === 0);
}

/**
 * What the user does with messages: tasks, triage and replies, the last two
 * with the model chosen at the time.
 */
function messageActions(
  api: Pick<AriadneBridge, 'call'>,
  { aiChoice, openTask }: Pick<MailViewOptions, 'aiChoice' | 'openTask'>,
): Pick<
  MailActions,
  'makeTask' | 'openTask' | 'triage' | 'writeDraft' | 'saveDraft' | 'send'
> {
  return {
    makeTask: (message) => api.call('mail.makeTask', { id: message.id }),
    openTask,
    triage: () =>
      api
        .call('mail.triage', { ai: aiChoice() })
        .then(triageOutcome, errorText),
    writeDraft: (id) => api.call('mail.writeDraft', { id, ai: aiChoice() }),
    saveDraft: (id, draft) => api.call('mail.saveDraft', { id, draft }),
    send: (id, text) => api.call('mail.send', { id, text }),
  };
}

/** Connecting and forgetting the account, which main does for the view. */
function accountActions(
  api: MailViewOptions['api'],
  {
    connected,
    disconnected,
    onError,
  }: {
    connected(next: MailStatus): void;
    disconnected(next: MailStatus): void;
    onError(error: unknown): void;
  },
): Pick<
  MailActions,
  'connect' | 'signInWithMicrosoft' | 'cancelMicrosoft' | 'disconnect'
> {
  return {
    connect: async (login) => connected(await api.connectMail(login)),
    signInWithMicrosoft: async () => connected(await api.signInWithMicrosoft()),
    cancelMicrosoft: () => api.cancelMicrosoftSignIn(),
    disconnect: () => void api.disconnectMail().then(disconnected, onError),
  };
}

/**
 * The Mail view: one account's inbox beside the open message, or the form
 * that connects an account. The list follows the host's `mail.changed`
 * events; each kind of request has its own sequence, so an older answer
 * never lands over a newer one.
 */
export function createMailView(options: MailViewOptions): MainAreaView<never> {
  const { root, api, onError } = options;
  const state = hiddenState();
  const seq = { status: 0, list: 0, message: 0 };
  /** Messages opened here, kept seen over any list answer that predates it. */
  const seenHere = new Set<number>();
  const render = () => draw(layout, state);

  function apply(next: MailStatus): void {
    seq.status += 1;
    if (!state.visible) return;
    state.status = next;
    render();
    void loadList().catch(onError);
  }

  async function loadStatus(): Promise<void> {
    const at = ++seq.status;
    const next = await api.call('mail.status');
    if (at !== seq.status || !state.visible) return;
    state.status = next;
    render();
  }

  async function loadList(): Promise<void> {
    const at = ++seq.list;
    const next = await api.call('mail.list');
    if (at !== seq.list || !state.visible) return;
    state.messages = next.map((m) =>
      seenHere.has(m.id) ? { ...m, seen: true } : m,
    );
    if (!next.some((message) => message.id === state.openId)) {
      state.openId = undefined;
      layout.reader.show({ kind: 'none' });
    }
    render();
  }

  /** Checks for new mail; an answer older than another status is dropped. */
  async function sync(): Promise<void> {
    const at = ++seq.status;
    const next = await api.call('mail.sync');
    if (at === seq.status) apply(next);
  }

  function open(id: number): void {
    const at = ++seq.message;
    state.openId = id;
    layout.reader.show({ kind: 'loading' });
    render();
    api.call('mail.get', { id }).then(
      (message) => {
        if (at !== seq.message || !state.visible) return;
        // Mark it read here too: the host's event may come before or after.
        seenHere.add(id);
        state.messages = state.messages.map((m) =>
          m.id === id ? { ...m, seen: true } : m,
        );
        layout.reader.show({ kind: 'message', message });
        render();
      },
      (error: unknown) => {
        if (at !== seq.message || !state.visible) return;
        layout.reader.show({ kind: 'error', text: errorText(error) });
      },
    );
  }

  const layout = createMailLayout(root, {
    check: () => void sync().catch(onError),
    ...accountActions(api, {
      connected: (next) => {
        state.reconnecting = false;
        apply(next);
      },
      disconnected: (next) => {
        state.messages = [];
        apply(next);
      },
      onError,
    }),
    reconnect: (shown) => {
      if (!shown) layout.form.cancel();
      state.reconnecting = shown;
      render();
    },
    open,
    ...messageActions(api, options),
    onError,
  });

  api.onHostEvent((event) => {
    if (event.event === 'mail.changed') apply(event.data.status);
  });

  render();
  return {
    get visible() {
      return state.visible;
    },
    show() {
      state.visible = true;
      root.hidden = false;
      render();
      layout.title.focus();
      void Promise.all([loadStatus(), loadList()])
        .then(() => {
          const now = state.status?.state;
          if (now === 'ready' || now === 'error') return sync();
          if (now === 'none') layout.form.focus();
          return undefined;
        })
        .catch(onError);
    },
    hide() {
      layout.reader.flush();
      layout.form.cancel();
      state.visible = false;
      root.hidden = true;
      // Drop answers to requests made while the view showed.
      seq.status += 1;
      seq.list += 1;
      seq.message += 1;
    },
    async catchUp() {
      if (state.visible) await Promise.all([loadStatus(), loadList()]);
    },
  };
}

export const mailView: MainViewPlugin = {
  spec: {
    name: 'mail',
    label: 'Mail',
    title: 'Read your mail',
    region: 'Mail',
    className: 'view wide',
    needsHost: true,
  },
  mount: (root, shell) =>
    createMailView({
      root,
      api: shell.api,
      openTask: (taskId) => shell.showTasks(taskId),
      aiChoice: () =>
        projectAi(shell.projects, shell.selectedProject).choice ??
        lastAiChoice(localStorage),
      onError: (error) => shell.showError(error),
    }),
};
