import { describe, expect, it } from 'vitest';
import { offeredWebPage } from './capture-web-page.ts';

const page = (url: string, markdown = '') => ({
  url,
  title: 'A post',
  markdown,
  truncated: false,
});

describe('offeredWebPage', () => {
  it('offers a web page with its selected text', () => {
    expect(
      offeredWebPage(page('https://example.com/a', ' Key line \n')),
    ).toEqual({
      url: 'https://example.com/a',
      title: 'A post',
      selection: 'Key line',
    });
  });

  it('offers nothing for no page or one that is not on the web', () => {
    expect(offeredWebPage(undefined)).toBeNull();
    expect(offeredWebPage(page('file:///etc/passwd'))).toBeNull();
    expect(offeredWebPage(page('chrome://settings'))).toBeNull();
  });

  it('cuts a long title and drops a selection too long to send', () => {
    const offer = offeredWebPage({
      ...page('https://example.com/', 'x'.repeat(200_001)),
      title: 't'.repeat(600),
    });
    expect(offer?.title).toHaveLength(500);
    expect(offer?.selection).toBe('');
  });
});
