import type { MailLogin, MailStatus } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** Signs in to a mail account and keeps its password in the OS keychain. */
export const CONNECT_MAIL_CHANNEL = 'ariadne:mail-connect';
/** Signs in with a Microsoft account in the browser and connects its mail. */
export const MICROSOFT_SIGN_IN_CHANNEL = 'ariadne:mail-microsoft-sign-in';
/** Stops a Microsoft sign-in that waits for the browser. */
export const CANCEL_MICROSOFT_CHANNEL = 'ariadne:mail-microsoft-cancel';
/** Forgets the mail account and its stored password. */
export const DISCONNECT_MAIL_CHANNEL = 'ariadne:mail-disconnect';

/**
 * What only main does for mail: it holds the account's secret, so a
 * window hands it over once (or signs in through main) and the host gets
 * it from main at every start.
 */
export interface MailApi {
  /** Rejects with words for the user when signing in or storing fails. */
  connectMail(login: MailLogin): Promise<MailStatus>;
  /** Opens Microsoft's sign-in in the browser; rejects with words for the user. */
  signInWithMicrosoft(): Promise<MailStatus>;
  cancelMicrosoftSignIn(): Promise<void>;
  disconnectMail(): Promise<MailStatus>;
}

export function mailApi(ipc: RendererIpc): MailApi {
  return {
    connectMail: (login) =>
      ipc.invoke(CONNECT_MAIL_CHANNEL, login) as Promise<MailStatus>,
    signInWithMicrosoft: () =>
      ipc.invoke(MICROSOFT_SIGN_IN_CHANNEL) as Promise<MailStatus>,
    cancelMicrosoftSignIn: () =>
      ipc.invoke(CANCEL_MICROSOFT_CHANNEL) as Promise<void>,
    disconnectMail: () =>
      ipc.invoke(DISCONNECT_MAIL_CHANNEL) as Promise<MailStatus>,
  };
}
