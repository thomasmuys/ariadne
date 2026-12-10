import type { MailAddress, MailSignIn, SmtpServer } from '@ariadne/contracts';
import { createTransport } from 'nodemailer';
import { RpcError } from '../rpc.ts';
import { isLoopback } from './imap.ts';

/** A reply on its way out. */
export interface OutgoingReply {
  from: string;
  to: MailAddress;
  subject: string;
  text: string;
  /** The Message-ID of the message it answers, if it had one. */
  inReplyTo: string | undefined;
  references: string[];
}

/** Sends one reply; the account's SMTP server, or a stand-in in tests. */
export type SendMail = (options: {
  server: SmtpServer;
  user: string;
  /** The app password, or a Microsoft account's access token. */
  secret: string;
  signIn: MailSignIn;
  reply: OutgoingReply;
}) => Promise<void>;

/**
 * Port 465 speaks TLS from the start. Any other port must upgrade with
 * STARTTLS before the password is sent, except on this computer (a local
 * bridge or a test server), as for IMAP.
 */
export function smtpTransport({ host, port }: SmtpServer) {
  if (port === 465) return { secure: true };
  return isLoopback(host)
    ? { secure: false, ignoreTLS: true }
    : { secure: false, requireTLS: true };
}

/** Sends with nodemailer, one connection per reply. */
export const sendWithSmtp: SendMail = async ({
  server,
  user,
  secret,
  signIn,
  reply,
}) => {
  const transport = createTransport({
    host: server.host,
    port: server.port,
    ...smtpTransport(server),
    // A Microsoft account signs in with its access token (XOAUTH2).
    auth:
      signIn === 'microsoft'
        ? { type: 'OAuth2', user, accessToken: secret }
        : { user, pass: secret },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    logger: false,
  });
  // Errors also reject `sendMail`; without a listener one would crash the host.
  transport.on('error', () => undefined);
  try {
    await transport.sendMail({
      from: reply.from,
      to: { name: reply.to.name, address: reply.to.address },
      subject: reply.subject,
      text: reply.text,
      ...(reply.inReplyTo ? { inReplyTo: reply.inReplyTo } : {}),
      ...(reply.references.length > 0 ? { references: reply.references } : {}),
      // Only the given recipient: never addresses found in the text.
      envelope: { from: reply.from, to: [reply.to.address] },
    });
  } catch (error) {
    throw smtpError(error, server.host, signIn);
  } finally {
    transport.close();
  }
};

/** An SMTP error in words the user can act on; never the secret. */
function smtpError(error: unknown, host: string, signIn: MailSignIn): RpcError {
  const details = error as { code?: unknown; responseCode?: unknown };
  // Only the codes: the error object can carry the connection's auth.
  console.error('[host] mail send failed', details.code, details.responseCode);
  if (details.code === 'EAUTH')
    return new RpcError(
      'bad_request',
      signIn === 'microsoft'
        ? `${host} refused the Microsoft sign-in for sending. A work account may need its admin to allow SMTP sending.`
        : `${host} refused the user name or app password for sending.`,
    );
  if (details.code === 'EENVELOPE')
    return new RpcError(
      'bad_request',
      `${host} refused to send to that address.`,
    );
  if (
    details.code === 'ETLS' ||
    (details.code === 'ESOCKET' && /tls|ssl/i.test(String(error)))
  )
    return new RpcError(
      'bad_request',
      `${host} does not offer an encrypted connection on that port. Use port 465 or 587.`,
    );
  return new RpcError(
    'bad_request',
    `Ariadne could not send through ${host}. Check the SMTP server and port.`,
  );
}
