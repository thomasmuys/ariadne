import { describe, expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { frameMayOpen } from './diagram-frames.ts';

describe('frameMayOpen', () => {
  const dir = join('/', 'app', 'out');
  const own = (name: string) => pathToFileURL(join(dir, name)).href;

  it('lets the diagram frame load, and no other file', () => {
    expect(frameMayOpen(own('diagram-frame.html'), dir)).toBe(true);
    expect(frameMayOpen(own('index.html'), dir)).toBe(false);
    expect(frameMayOpen('file://server/share/x.html', dir)).toBe(false);
    expect(frameMayOpen(`${own('diagram-frame.html')}?x`, dir)).toBe(false);
  });

  it('leaves other addresses to their own checks', () => {
    expect(frameMayOpen('https://www.youtube-nocookie.com/embed/x', dir)).toBe(
      true,
    );
    expect(frameMayOpen('ariadne-mail://message/1', dir)).toBe(true);
  });
});
