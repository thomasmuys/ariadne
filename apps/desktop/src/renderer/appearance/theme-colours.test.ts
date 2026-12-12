// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Appearance } from '../../appearance.ts';
import { followThemeColours } from './theme-colours.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve));

function memoryStorage(initial?: string) {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set('ariadne.appearance', initial);
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

function setup(answer: Promise<Appearance>, storage = memoryStorage()) {
  let push: (appearance: Appearance) => void = () => undefined;
  const api = {
    getAppearance: vi.fn(() => answer),
    onAppearance: vi.fn((listener: (appearance: Appearance) => void) => {
      push = listener;
      return () => undefined;
    }),
  };
  const colours = followThemeColours(api, document, storage);
  return { api, colours, storage, push: (a: Appearance) => push(a) };
}

/** The accent the window's own sheet sets, if it has one. */
function paintedAccent(): string | undefined {
  const sheet = document.adoptedStyleSheets.at(-1);
  if (!sheet) return undefined;
  const text = [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
  return /--accent:\s*(#[0-9a-f]{6})/.exec(text)?.[1];
}

const indigo: Appearance = {
  accent: 'indigo',
  contrast: 'standard',
  pageFont: 'sans',
  pageFamily: '',
};
const rose: Appearance = {
  accent: 'rose',
  contrast: 'high',
  pageFont: 'sans',
  pageFamily: '',
};
const plain: Appearance = {
  accent: 'monochrome',
  contrast: 'standard',
  pageFont: 'sans',
  pageFamily: '',
};

afterEach(() => {
  document.adoptedStyleSheets = [];
});

describe('followThemeColours', () => {
  it('adds no sheet for the default, which theme.css already has', async () => {
    const { colours } = setup(Promise.resolve(plain));
    await tick();
    expect(document.adoptedStyleSheets).toHaveLength(0);
    expect(colours.current()).toEqual(plain);
  });

  it("paints main's answer and keeps it for the next window", async () => {
    const { colours, storage } = setup(Promise.resolve(indigo));
    await tick();
    expect(colours.current()).toEqual(indigo);
    expect(document.adoptedStyleSheets).toHaveLength(1);
    expect(paintedAccent()).toMatch(/^#/);
    expect(JSON.parse(storage.items.get('ariadne.appearance') ?? '')).toEqual(
      indigo,
    );
  });

  it('paints the kept appearance before main answers', () => {
    const { colours } = setup(
      new Promise(() => undefined),
      memoryStorage(JSON.stringify(rose)),
    );
    expect(colours.current()).toEqual(rose);
    expect(document.adoptedStyleSheets).toHaveLength(1);
  });

  it('reads past a damaged or unknown kept value', () => {
    for (const kept of ['{', '"x"', JSON.stringify({ accent: 'green' })]) {
      const { colours } = setup(
        new Promise(() => undefined),
        memoryStorage(kept),
      );
      expect(colours.current()).toEqual(plain);
    }
  });

  it('follows changes from main and drops an older answer', async () => {
    let answer: (appearance: Appearance) => void = () => undefined;
    const { colours, push } = setup(
      new Promise((resolve) => (answer = resolve)),
    );
    const heard: Appearance[] = [];
    colours.onChange((appearance) => heard.push(appearance));
    push(rose);
    answer(indigo);
    await tick();
    expect(colours.current()).toEqual(rose);
    expect(heard).toEqual([rose]);
    push(plain);
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it('paints a preview at once, over an answer still on its way', async () => {
    let answer: (appearance: Appearance) => void = () => undefined;
    const { colours } = setup(new Promise((resolve) => (answer = resolve)));
    colours.paint(rose);
    const roseAccent = paintedAccent();
    answer(indigo);
    await tick();
    expect(colours.current()).toEqual(rose);
    colours.paint(indigo);
    expect(paintedAccent()).not.toBe(roseAccent);
  });

  it('passes over older choices main sends back while a preview waits', () => {
    const { colours, push } = setup(new Promise(() => undefined));
    colours.paint(indigo);
    colours.paint(rose);
    push(indigo);
    expect(colours.current()).toEqual(rose);
    push(rose);
    push(plain);
    expect(colours.current()).toEqual(plain);
  });

  it('ends a preview when the save is refused', () => {
    const { colours, push } = setup(new Promise(() => undefined));
    colours.paint(rose);
    colours.settle(indigo);
    push(plain);
    expect(colours.current()).toEqual(plain);
  });

  it('sets the page font on the root, with no sheet for default colours', () => {
    const { colours, push } = setup(new Promise(() => undefined));
    expect(document.documentElement.dataset.pageFont).toBe('sans');
    push({ ...plain, pageFont: 'serif', pageFamily: '' });
    expect(document.documentElement.dataset.pageFont).toBe('serif');
    expect(document.adoptedStyleSheets).toHaveLength(0);
    colours.paint({ ...rose, pageFont: 'serif', pageFamily: '' });
    expect(document.documentElement.dataset.pageFont).toBe('serif');
    expect(paintedAccent()).toMatch(/^#/);
    colours.paint(rose);
    expect(document.documentElement.dataset.pageFont).toBe('sans');
  });

  it('keeps other adopted sheets', () => {
    const other = new CSSStyleSheet();
    document.adoptedStyleSheets = [other];
    const { colours } = setup(new Promise(() => undefined));
    colours.paint(indigo);
    colours.paint(plain);
    expect(document.adoptedStyleSheets).toEqual([other]);
  });
});
