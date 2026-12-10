import type { MailLogin, MailStatus } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** Signs in to a mail account and keeps its password in the OS keychain. */
export const CONNECT_MAIL_CHANNEL = 'ariadne:mail-connect';
/** Forgets the mail account and its stored password. */
export const DISCONNECT_MAIL_CHANNEL = 'ariadne:mail-disconnect';

/**
 * What only main does for mail: it holds the app password, so a window
 * hands it over once and the host gets it from main at every start.
 */
export interface MailApi {
  /** Rejects with words for the user when signing in or storing fails. */
  connectMail(login: MailLogin): Promise<MailStatus>;
  disconnectMail(): Promise<MailStatus>;
}

export function mailApi(ipc: RendererIpc): MailApi {
  return {
    connectMail: (login) =>
      ipc.invoke(CONNECT_MAIL_CHANNEL, login) as Promise<MailStatus>,
    disconnectMail: () =>
      ipc.invoke(DISCONNECT_MAIL_CHANNEL) as Promise<MailStatus>,
  };
}
