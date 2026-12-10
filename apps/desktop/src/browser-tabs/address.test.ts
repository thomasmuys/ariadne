import { describe, expect, it } from 'vitest';
import { addressUrl } from './address.ts';

const search = (words: string) =>
  `https://duckduckgo.com/?q=${encodeURIComponent(words)}`;

describe('addressUrl', () => {
  it('loads web addresses as typed', () => {
    expect(addressUrl('https://example.com/a?b=1')).toBe(
      'https://example.com/a?b=1',
    );
    expect(addressUrl('  http://example.com  ')).toBe('http://example.com/');
  });

  it('adds https to a bare host, and http for this computer', () => {
    expect(addressUrl('example.com')).toBe('https://example.com/');
    expect(addressUrl('docs.example.org/guide#part')).toBe(
      'https://docs.example.org/guide#part',
    );
    expect(addressUrl('localhost:3000/app')).toBe('http://localhost:3000/app');
  });

  it('searches for words and anything that is not a web address', () => {
    expect(addressUrl('tiptap collaboration')).toBe(
      search('tiptap collaboration'),
    );
    expect(addressUrl('electron')).toBe(search('electron'));
    expect(addressUrl('javascript:alert(1)')).toBe(
      search('javascript:alert(1)'),
    );
    expect(addressUrl('file:///etc/passwd')).toBe(search('file:///etc/passwd'));
    expect(addressUrl('mailto:me@example.com')).toBe(
      search('mailto:me@example.com'),
    );
  });

  it('ignores empty text and cuts very long text', () => {
    expect(addressUrl('   ')).toBeUndefined();
    const long = addressUrl('a '.repeat(5000));
    expect(long?.length).toBeLessThan(5000);
  });
});
