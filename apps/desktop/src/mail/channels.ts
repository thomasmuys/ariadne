import type {
  MailAttachmentRef,
  MailLogin,
  MailStatus,
} from '@ariadne/contracts';
import { listen, type RendererIpc } from '../bridge-ipc.ts';

/** Signs in to a mail account and keeps its password in the OS keychain. */
export const CONNECT_MAIL_CHANNEL = 'ariadne:mail-connect';
/** Signs in with a Microsoft account in the browser and connects its mail. */
export const MICROSOFT_SIGN_IN_CHANNEL = 'ariadne:mail-microsoft-sign-in';
/** Stops a Microsoft sign-in that waits for the browser. */
export const CANCEL_MICROSOFT_CHANNEL = 'ariadne:mail-microsoft-cancel';
/** Forgets the mail account and its stored password. */
export const DISCONNECT_MAIL_CHANNEL = 'ariadne:mail-disconnect';
/** Opens a message's attachment with the computer's own app. */
export const OPEN_ATTACHMENT_CHANNEL = 'ariadne:mail-open-attachment';
/** Saves a message's attachment where the user chooses. */
export const SAVE_ATTACHMENT_CHANNEL = 'ariadne:mail-save-attachment';

/**
 * Main asks a window to show Mail on a list (`inbox` or `scheduled`), after
 * a click on a scheduled mail's notification.
 */
export const OPEN_MAIL_LIST_CHANNEL = 'ariadne:mail-open-list';

/** An attachment, with the name the reader shows for it. */
export type NamedAttachment = MailAttachmentRef & { name: string };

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
  /**
   * Opens an attachment with its default app, or shows it in its folder
   * when it is a program or script.
   */
  openMailAttachment(attachment: NamedAttachment): Promise<void>;
  /** Asks where to save an attachment and saves it; false when cancelled. */
  saveMailAttachment(attachment: NamedAttachment): Promise<boolean>;
  /** The user clicked a scheduled mail's notification: show that list. */
  onOpenMailList(listener: (list: string) => void): () => void;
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
    openMailAttachment: (attachment) =>
      ipc.invoke(OPEN_ATTACHMENT_CHANNEL, attachment) as Promise<void>,
    saveMailAttachment: (attachment) =>
      ipc.invoke(SAVE_ATTACHMENT_CHANNEL, attachment) as Promise<boolean>,
    onOpenMailList: (listener) => listen(ipc, OPEN_MAIL_LIST_CHANNEL, listener),
  };
}
