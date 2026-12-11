import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendWithSmtp, smtpTransport, type OutgoingMail } from './smtp.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';

let smtp: SmtpStandIn;
beforeEach(async () => {
  smtp = await startSmtpStandIn({ user: 'me@example.com', password: 'pw' });
});
afterEach(() => smtp.close());

const mail: OutgoingMail = {
  from: 'me@example.com',
  to: [{ name: 'Ann', address: 'ann@example.com' }],
  cc: [],
  bcc: [],
  files: [],
  subject: 'Re: Lunch?',
  text: 'Friday works.\nBcc: evil@example.com',
  inReplyTo: undefined,
  references: [],
};

describe('sendWithSmtp', () => {
  it('sends to the one recipient, whatever the text says', async () => {
    await sendWithSmtp({
      server: { host: '127.0.0.1', port: smtp.port },
      user: 'me@example.com',
      secret: 'pw',
      signIn: 'password',
      mail,
    });
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0]?.to).toEqual(['ann@example.com']);
    const [headers = ''] = (smtp.received[0]?.raw ?? '').split('\r\n\r\n');
    expect(headers).toMatch(/^To: Ann <ann@example.com>$/m);
    expect(headers).not.toMatch(/^Bcc:/m);
  });

  it('sends one mail to several recipients', async () => {
    await sendWithSmtp({
      server: { host: '127.0.0.1', port: smtp.port },
      user: 'me@example.com',
      secret: 'pw',
      signIn: 'password',
      mail: {
        ...mail,
        to: [
          { name: '', address: 'ann@example.com' },
          { name: '', address: 'bo@example.com' },
        ],
      },
    });
    expect(smtp.received[0]?.to).toEqual(['ann@example.com', 'bo@example.com']);
    expect(smtp.received[0]?.raw).toMatch(
      /^To: ann@example.com, bo@example.com$/m,
    );
  });

  it('says when the server refuses the password', async () => {
    await expect(
      sendWithSmtp({
        server: { host: '127.0.0.1', port: smtp.port },
        user: 'me@example.com',
        secret: 'wrong',
        signIn: 'password',
        mail,
      }),
    ).rejects.toThrow('127.0.0.1 refused the user name or app password');
    expect(smtp.received).toEqual([]);
  });

  it('signs in to a Microsoft account with its access token', async () => {
    await sendWithSmtp({
      server: { host: '127.0.0.1', port: smtp.port },
      user: 'me@example.com',
      secret: 'pw',
      signIn: 'microsoft',
      mail,
    });
    expect(smtp.received).toHaveLength(1);
    await expect(
      sendWithSmtp({
        server: { host: '127.0.0.1', port: smtp.port },
        user: 'me@example.com',
        secret: 'expired',
        signIn: 'microsoft',
        mail,
      }),
    ).rejects.toThrow('refused the Microsoft sign-in');
  });
});

describe('smtpTransport', () => {
  it('sends the password only over TLS, except on this computer', () => {
    expect(smtpTransport({ host: 'smtp.example.com', port: 465 })).toEqual({
      secure: true,
    });
    expect(smtpTransport({ host: 'smtp.example.com', port: 587 })).toEqual({
      secure: false,
      requireTLS: true,
    });
    expect(smtpTransport({ host: 'localhost', port: 2525 })).toEqual({
      secure: false,
      ignoreTLS: true,
    });
  });
});
