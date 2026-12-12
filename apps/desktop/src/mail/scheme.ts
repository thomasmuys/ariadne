import { protocol } from 'electron';
import { MAIL_URL_SCHEME, mailFromUrl } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import { mailPage, mailPolicy } from './frame.ts';

/** Serves messages' HTML from the host. Call once the app is ready. */
export function serveMail(client: HostClient): void {
  protocol.handle(MAIL_URL_SCHEME, async (request) => {
    const target = mailFromUrl(request.url);
    if (!target || request.method !== 'GET')
      return new Response(null, { status: 404 });
    try {
      const message = await client.call('mail.get', {
        id: target.id,
        peek: true,
      });
      return new Response(mailPage(message), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': mailPolicy(target.images),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-dns-prefetch-control': 'off',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
