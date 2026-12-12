import { describe, expect, it } from 'vitest';
import { WebFetcher } from './web-fetch.ts';

describe('WebFetcher.post', () => {
  const web = new WebFetcher({ userAgent: 'test' });
  const form = { form: 'List-Unsubscribe=One-Click', timeoutMs: 2_000 };

  it('posts to https only', async () => {
    await expect(web.post('http://news.example/u', form)).rejects.toThrow(
      'Not an https link',
    );
  });

  it('never connects to this machine or a private network', async () => {
    await expect(web.post('https://127.0.0.1/u', form)).rejects.toThrow(
      'Refusing to connect',
    );
    const rebinding = new WebFetcher({
      userAgent: 'test',
      resolve: () => Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
    });
    await expect(
      rebinding.post('https://news.example/u', form),
    ).rejects.toThrow('Refusing to connect');
  });
});
