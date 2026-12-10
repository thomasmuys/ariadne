import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';

const opened: string[] = [];
vi.mock('electron', () => ({
  shell: {
    openExternal: (url: string) => {
      opened.push(url);
      return Promise.resolve();
    },
  },
}));

const { openPdfLinks } = await import('./pdf-links.ts');
const { PDF_LINK_CHANNEL } = await import('./channels.ts');

const PAGE = 'file:///app/index.html';
const VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';
const STORED_PDF = 'ariadne-file://files/4e0445b8#navpanes=0&view=FitH';

/** A frame as `framesInSubtree` lists it. */
const frame = (origin: string, parentUrl?: string) => ({
  origin,
  parent: parentUrl === undefined ? null : { url: parentUrl },
});

/** The frames of a window that shows a stored PDF in a page. */
const withPdf = [
  frame('file://'),
  frame('ariadne-file://files', PAGE),
  frame(VIEWER, STORED_PDF),
];

/** A main window's page, recording what is sent to it. */
function windowPage(frames: ReturnType<typeof frame>[], now = () => 0) {
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { framesInSubtree: frames },
    sent: [] as unknown[][],
    send(...args: unknown[]) {
      this.sent.push(args);
    },
  });
  openPdfLinks(contents as unknown as WebContents, now);
  /** Emits `will-navigate`; resolves to whether it was stopped. */
  const navigate = (
    url: string,
    options: { isMainFrame?: boolean; initiator?: object | null } = {},
  ) => {
    const event = {
      url,
      isMainFrame: options.isMainFrame ?? true,
      initiator: options.initiator ?? null,
      preventDefault: vi.fn(),
    };
    contents.emit('will-navigate', event);
    return event.preventDefault.mock.calls.length > 0;
  };
  return { contents, navigate };
}

describe('links clicked in a PDF', () => {
  it('opens a web link in a browser tab, through the window', () => {
    opened.length = 0;
    const { contents, navigate } = windowPage(withPdf);
    expect(navigate('https://example.com/a?b=1#c')).toBe(true);
    expect(contents.sent).toEqual([
      [PDF_LINK_CHANNEL, 'https://example.com/a?b=1#c'],
    ]);
    expect(opened).toEqual([]);
  });

  it('opens a mailto link in the mail app, without the fields that trick mail apps', () => {
    opened.length = 0;
    const { contents, navigate } = windowPage(withPdf);
    navigate('mailto:a@example.com?subject=Hi&attach=/etc/passwd');
    expect(opened).toEqual(['mailto:a@example.com?subject=Hi']);
    expect(contents.sent).toEqual([]);
  });

  it('opens nothing for any other kind of link', () => {
    opened.length = 0;
    const { contents, navigate } = windowPage(withPdf);
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<b>hi</b>',
      'ariadne-file://files/other',
      'chrome://settings',
      'https://user:pw@example.com/',
    ])
      navigate(url);
    expect(contents.sent).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('leaves navigations the app’s page or its frames start to the window', () => {
    opened.length = 0;
    const { contents, navigate } = windowPage(withPdf);
    expect(navigate('https://example.com/', { initiator: { url: PAGE } })).toBe(
      false,
    );
    expect(navigate('https://example.com/', { isMainFrame: false })).toBe(
      false,
    );
    expect(contents.sent).toEqual([]);
  });

  it('opens nothing when no stored PDF is shown', () => {
    opened.length = 0;
    const noPdf = windowPage([frame('file://')]);
    noPdf.navigate('https://example.com/');
    // The viewer showing something other than a stored file.
    const otherPdf = windowPage([
      frame('file://'),
      frame(VIEWER, 'https://example.com/a.pdf'),
    ]);
    otherPdf.navigate('https://example.com/');
    expect(noPdf.contents.sent).toEqual([]);
    expect(otherPdf.contents.sent).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('opens at most one link a second, so a PDF cannot open a flood of tabs', () => {
    opened.length = 0;
    let time = 10_000;
    const { contents, navigate } = windowPage(withPdf, () => time);
    navigate('https://example.com/1');
    time += 400;
    navigate('https://example.com/2');
    navigate('mailto:a@example.com');
    time += 1000;
    navigate('https://example.com/3');
    expect(contents.sent).toEqual([
      [PDF_LINK_CHANNEL, 'https://example.com/1'],
      [PDF_LINK_CHANNEL, 'https://example.com/3'],
    ]);
    expect(opened).toEqual([]);
  });
});
