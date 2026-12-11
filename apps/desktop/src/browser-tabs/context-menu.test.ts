import { describe, expect, it, vi } from 'vitest';
import {
  menuTemplate,
  pageMenu,
  type MenuParams,
  type MenuTab,
  type PageMenuEntry,
} from './context-menu.ts';

const SPOT = { x: 12, y: 34 };
const TAB: MenuTab = { canGoBack: true, canGoForward: false, byAgent: false };

function params(more: Partial<MenuParams> = {}): MenuParams {
  return {
    ...SPOT,
    linkURL: '',
    srcURL: '',
    pageURL: 'https://example.com/page',
    mediaType: 'none',
    hasImageContents: false,
    isEditable: false,
    selectionText: '',
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: true,
      canDelete: false,
      canSelectAll: true,
      canEditRichly: false,
    },
    ...more,
  };
}

/** The menu as its labels, a disabled item in brackets, lines as `—`. */
function labels(entries: PageMenuEntry[]): string[] {
  return entries.map((entry) => {
    if (entry === 'separator') return '—';
    return entry.enabled === false ? `(${entry.label})` : entry.label;
  });
}

function action(entries: PageMenuEntry[], label: string) {
  const found = entries.find(
    (entry) => entry !== 'separator' && entry.label === label,
  );
  return found === 'separator' ? undefined : found?.action;
}

describe('pageMenu', () => {
  it('gives the page Back, Forward, Reload, printing, its source and Inspect', () => {
    const menu = pageMenu(params(), TAB);
    expect(labels(menu)).toEqual([
      'Back',
      '(Forward)',
      'Reload',
      'Save as PDF',
      'Print…',
      'View page source',
      '—',
      'Inspect',
    ]);
    expect(action(menu, 'View page source')).toEqual({
      type: 'open-tab',
      url: 'view-source:https://example.com/page',
      background: false,
    });
    expect(action(menu, 'Inspect')).toEqual({ type: 'inspect', ...SPOT });
  });

  it('prints the page and saves it as a PDF, but not in an agent’s tab', () => {
    const menu = pageMenu(params(), TAB);
    expect(action(menu, 'Print…')).toEqual({ type: 'print' });
    expect(action(menu, 'Save as PDF')).toEqual({ type: 'save-pdf' });
    const agents = pageMenu(params(), { ...TAB, byAgent: true });
    expect(labels(agents)).toContain('Print…');
    expect(labels(agents)).not.toContain('Save as PDF');
  });

  it('leaves out the source of a page that is not on the web', () => {
    const menu = pageMenu(params({ pageURL: 'view-source:https://a.b/' }), TAB);
    expect(labels(menu)).not.toContain('View page source');
  });

  it('opens and copies a link instead of the page items', () => {
    const menu = pageMenu(params({ linkURL: 'https://example.com/a' }), TAB);
    expect(labels(menu)).toEqual([
      'Open link in new tab',
      'Open link in background tab',
      'Copy link address',
      '—',
      'Inspect',
    ]);
    expect(action(menu, 'Open link in background tab')).toEqual({
      type: 'open-tab',
      url: 'https://example.com/a',
      background: true,
    });
  });

  it('only copies a link that is not a web page', () => {
    const menu = pageMenu(params({ linkURL: 'mailto:me@example.com' }), TAB);
    expect(labels(menu)).toEqual(['Copy link address', '—', 'Inspect']);
    expect(action(menu, 'Copy link address')).toEqual({
      type: 'copy-text',
      text: 'mailto:me@example.com',
    });
  });

  it('opens, copies and saves an image, also when it is a link', () => {
    const image = {
      mediaType: 'image' as const,
      srcURL: 'https://example.com/cat.png',
      hasImageContents: true,
      linkURL: 'https://example.com/cats',
    };
    const menu = pageMenu(params(image), TAB);
    expect(labels(menu)).toEqual([
      'Open link in new tab',
      'Open link in background tab',
      'Copy link address',
      '—',
      'Open image in new tab',
      'Copy image',
      'Save image',
      '—',
      'Inspect',
    ]);
    expect(action(menu, 'Copy image')).toEqual({ type: 'copy-image', ...SPOT });
    expect(action(menu, 'Save image')).toEqual({
      type: 'save-image',
      url: 'https://example.com/cat.png',
    });
  });

  it("gives agents' tabs no Save image, since they can't download", () => {
    const image = params({
      mediaType: 'image',
      srcURL: 'https://example.com/cat.png',
    });
    const menu = pageMenu(image, { ...TAB, byAgent: true });
    expect(labels(menu)).toEqual([
      'Open image in new tab',
      '(Copy image)',
      '—',
      'Inspect',
    ]);
  });

  it('copies and searches the selected text, shown short on one line', () => {
    const selectionText = '  A & B\n are\tboth letters of the alphabet ';
    const menu = pageMenu(params({ selectionText }), TAB);
    expect(labels(menu)).toEqual([
      'Copy',
      'Search DuckDuckGo for “A & B are both letters of the…”',
      '—',
      'Inspect',
    ]);
    expect(action(menu, labels(menu)[1]!)).toEqual({
      type: 'open-tab',
      url: 'https://duckduckgo.com/?q=A%20%26%20B%0A%20are%09both%20letters%20of%20the%20alphabet',
      background: false,
    });
  });

  it('searches at most 1,000 characters of a long selection', () => {
    const menu = pageMenu(params({ selectionText: 'a'.repeat(5000) }), TAB);
    const search = menu[1];
    expect(search !== 'separator' && search?.action).toEqual({
      type: 'open-tab',
      url: `https://duckduckgo.com/?q=${'a'.repeat(1000)}`,
      background: false,
    });
  });

  it('never fails on a split emoji or a lone surrogate, and drops hidden marks', () => {
    for (const selectionText of [`${'a'.repeat(999)}😀`, 'x\uD800y']) {
      expect(() => pageMenu(params({ selectionText }), TAB)).not.toThrow();
    }
    const menu = pageMenu(params({ selectionText: 'evil\u202Etxt.exe' }), TAB);
    expect(labels(menu)[1]).toBe('Search DuckDuckGo for “eviltxt.exe”');
  });

  it('leaves out a link address too long to copy', () => {
    const linkURL = `data:text/plain,${'a'.repeat(5000)}`;
    expect(labels(pageMenu(params({ linkURL }), TAB))).not.toContain(
      'Copy link address',
    );
  });

  it('edits a text field, as far as it can be', () => {
    const menu = pageMenu(
      params({ isEditable: true, selectionText: 'hi' }),
      TAB,
    );
    expect(labels(menu)).toEqual([
      '(Cut)',
      '(Copy)',
      'Paste',
      'Select all',
      '—',
      'Inspect',
    ]);
    expect(action(menu, 'Select all')).toEqual({
      type: 'edit',
      command: 'selectAll',
    });
  });

  it('offers spelling suggestions for a misspelled word in a field', () => {
    const menu = pageMenu(
      params({
        isEditable: true,
        misspelledWord: 'teh',
        dictionarySuggestions: ['the', 'ten', 'tea', 'tech', 'eh', 'heh'],
      }),
      TAB,
    );
    expect(labels(menu).slice(0, 7)).toEqual([
      'the',
      'ten',
      'tea',
      'tech',
      'eh',
      'Add to dictionary',
      '—',
    ]);
    expect(action(menu, 'the')).toEqual({
      type: 'replace-misspelling',
      word: 'the',
    });
    expect(action(menu, 'Add to dictionary')).toEqual({
      type: 'add-to-dictionary',
      word: 'teh',
    });
  });

  it('says so when a misspelled word has no suggestions', () => {
    const menu = pageMenu(
      params({ isEditable: true, misspelledWord: 'qzxv' }),
      TAB,
    );
    expect(labels(menu).slice(0, 2)).toEqual([
      '(No spelling suggestions)',
      'Add to dictionary',
    ]);
  });
});

describe('menuTemplate', () => {
  it('runs an item’s action on click, keeps & as is and shows keys', () => {
    const run = vi.fn();
    const template = menuTemplate(
      [
        {
          label: 'Search for “A & B”',
          action: { type: 'go', step: 'reload' },
        },
        'separator',
        {
          label: 'Paste',
          action: { type: 'edit', command: 'paste' },
          enabled: false,
          accelerator: 'CmdOrCtrl+V',
        },
      ],
      run,
    );
    expect(template.map((item) => ({ ...item, click: undefined }))).toEqual([
      { label: 'Search for “A && B”', enabled: true },
      { type: 'separator' },
      {
        label: 'Paste',
        enabled: false,
        accelerator: 'CmdOrCtrl+V',
        registerAccelerator: false,
      },
    ]);
    (template[0]?.click as () => void)();
    expect(run).toHaveBeenCalledWith({ type: 'go', step: 'reload' });
  });
});
