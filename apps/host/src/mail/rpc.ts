import type { RpcMethodName } from '@ariadne/contracts';
import { AiService } from '../ai/ai.ts';
import { connectionEnv } from '../ai/sign-in-folder.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { MailAgent } from './agent.ts';
import { MailAssistant } from './assistant.ts';
import { MailAttachments } from './attachments.ts';
import { MailDrafts } from './drafts.ts';
import { MailFolderBrowser } from './folders.ts';
import { mailLater } from './later-rpc.ts';
import { openImapSession } from './imap.ts';
import { Mail } from './mail.ts';
import { MailMoves } from './moves.ts';
import { MailOutbox } from './outbox.ts';
import { sendWithSmtp } from './smtp.ts';
import { MailUnsubscriber } from './unsubscribe.ts';
import { WebFetcher } from '../web-fetch.ts';

/** How one-click unsubscribes name themselves to the sender's site. */
const USER_AGENT = 'Mozilla/5.0 (compatible; AriadneMail/1.0)';

type MailMethod = Extract<RpcMethodName, `mail.${string}`>;

/** Triage and drafted replies, on the default identity's AI. */
function mailAssistant(
  {
    db,
    workspace,
    aiModel,
    claude,
  }: Pick<HostContext, 'db' | 'workspace' | 'aiModel' | 'claude'>,
  mail: Mail,
  changed: () => void,
): MailAssistant {
  const { connections, identities, usage } = workspace;
  // Mail is outside every project: it works as the default identity.
  const identity = () => identities.resolve(null);
  return new MailAssistant({
    db,
    mail,
    ai: new AiService({
      db,
      claude: claudeAccess(claude),
      ...(aiModel ? { model: aiModel } : {}),
      signIn: () => connectionEnv(connections, identity().connections.claude),
      usage: {
        store: usage,
        spender: () => {
          const { id, connections: own } = identity();
          return { identityId: id, connection: own.claude };
        },
      },
    }),
    semantic: workspace.semantic,
    memory: workspace.memory,
    changed,
  });
}

/** Unsubscribing, by SMTP and one-click requests to the open web only. */
const mailUnsubscriber = (
  db: HostContext['db'],
  mail: Mail,
  clients: HostContext['clients'],
) =>
  new MailUnsubscriber({
    db,
    mail,
    changed: (data) =>
      clients.broadcast({ type: 'event', event: 'mail.unsubscribed', data }),
    send: sendWithSmtp,
    web: new WebFetcher({ userAgent: USER_AGENT }),
  });

/**
 * Mail: one IMAP account's inbox, triage and replies. Every client hears
 * each change, since the app's windows share one connection.
 */
export function mailFeature({
  db,
  workspace,
  clients,
  aiModel,
  claude,
}: HostContext): HostFeature<MailMethod> & { agentTools: { mail: MailAgent } } {
  const changed = () =>
    clients.broadcast({
      type: 'event',
      event: 'mail.changed',
      data: { status: mail.status() },
    });
  const mail = new Mail({
    db,
    tasks: workspace.tasks,
    open: openImapSession,
    changed,
  });
  const moves = new MailMoves({ db, mail });
  const folders = new MailFolderBrowser({ db, mail });
  const attachments = new MailAttachments({
    db,
    mail,
    files: workspace.files,
    pages: workspace.pages,
  });
  const drafts = new MailDrafts({ db, changed });
  const outbox = new MailOutbox({
    db,
    mail,
    send: sendWithSmtp,
    files: (id) => attachments.all(id),
    drafts,
  });
  const unsubscriber = mailUnsubscriber(db, mail, clients);
  const later = mailLater({ db, mail, outbox, drafts, clients });
  const assistant = mailAssistant(
    { db, workspace, aiModel, claude },
    mail,
    changed,
  );
  return {
    handlers: {
      'mail.status': () => mail.status(),
      'mail.list': (asked) => mail.list(asked?.folder),
      'mail.folders': () => mail.folders(),
      'mail.openFolder': ({ id, more }) => folders.open(id, more),
      'mail.search': (asked) => mail.search(asked),
      'mail.get': async ({ id, peek }) => {
        const message = await mail.get(id, peek);
        return { ...message, reply: await outbox.current(id) };
      },
      'mail.conversation': ({ id }) => mail.conversation(id),
      'mail.sync': () => mail.sync(),
      'mail.triage': ({ ai }) => assistant.triage(ai),
      'mail.writeDraft': ({ id, ai }) => assistant.writeDraft(id, ai),
      'mail.reply': ({ id, kind }) => outbox.reply(id, kind),
      'mail.saveDraft': ({ id, draft, head }) => {
        outbox.saveDraft(id, draft, head);
        return null;
      },
      'mail.send': (asked) => outbox.send(asked),
      'mail.sendNew': (draft) => outbox.sendNew(draft),
      'mail.drafts': () => drafts.list(),
      'mail.saveNewDraft': ({ id, ...fields }) => drafts.save(fields, { id }),
      'mail.deleteDraft': ({ id }) => {
        drafts.delete(id);
        return null;
      },
      ...later.handlers,
      'mail.makeTask': ({ id }) => mail.makeTask(id),
      'mail.move': ({ id, to }) => moves.move(id, to),
      'mail.undoMove': ({ id }) => moves.undo(id),
      'mail.unsubscribeOptions': ({ id }) => unsubscriber.options(id),
      'mail.unsubscribe': ({ id }) => unsubscriber.unsubscribe(id),
      'mail.markUnread': ({ id }) => {
        mail.markConversation(id, false);
        return null;
      },
      'mail.readAttachment': async ({ id, index, offset, length }) => {
        const part = await attachments.read({ id, index }, offset, length);
        return { ...part, data: part.data.toString('base64') };
      },
      'mail.attachToPage': async ({ id, index, pageId }) => ({
        pageId,
        file: await attachments.addToPage({ id, index }, pageId),
      }),
      'mail.connect': (login) => mail.connect(login),
      'mail.unlock': ({ secret }) => mail.unlock(secret),
      'mail.disconnect': () => {
        attachments.close();
        return mail.disconnect();
      },
    },
    agentTools: {
      mailSubject: (messageId) => mail.subjectOf(messageId),
      mail: new MailAgent({
        db,
        mail,
        moves,
        outbox,
        drafts,
        folders,
        snoozes: later.snoozes,
        schedule: later.schedule,
        unsubscriber,
      }),
    },
    close: async () => {
      assistant.close();
      attachments.close();
      await later.close();
      await mail.close();
    },
  };
}
