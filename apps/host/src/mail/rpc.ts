import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { openImapSession } from './imap.ts';
import { Mail } from './mail.ts';

type MailMethod = Extract<RpcMethodName, `mail.${string}`>;

/**
 * Mail: one IMAP account's inbox. Every client hears each change, since
 * the app's windows share one connection.
 */
export function mailFeature({
  db,
  workspace,
  clients,
}: HostContext): HostFeature<MailMethod> {
  const mail = new Mail({
    db,
    tasks: workspace.tasks,
    open: openImapSession,
    changed: (status) =>
      clients.broadcast({
        type: 'event',
        event: 'mail.changed',
        data: { status },
      }),
  });
  return {
    handlers: {
      'mail.status': () => mail.status(),
      'mail.list': () => mail.list(),
      'mail.get': ({ id }) => mail.get(id),
      'mail.sync': () => mail.sync(),
      'mail.makeTask': ({ id }) => mail.makeTask(id),
      'mail.connect': (login) => mail.connect(login),
      'mail.unlock': ({ password }) => mail.unlock(password),
      'mail.disconnect': () => mail.disconnect(),
    },
    close: () => mail.close(),
  };
}
