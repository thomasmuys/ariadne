// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Appearance, DEFAULT_APPEARANCE } from '../../appearance.ts';
import { createPageFontChoice, familiesOf } from './page-font.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve));

function setup(
  start: Appearance = DEFAULT_APPEARANCE,
  listFonts = vi.fn(async () => ['Arial', 'Calibri', 'Fira Sans']),
) {
  let now = start;
  const choose = vi.fn((change: Partial<Appearance>) => {
    now = { ...now, ...change };
    part.show(now);
  });
  const part = createPageFontChoice({ current: () => now, choose, listFonts });
  document.body.append(part.row);
  part.show(now);
  const button = (value: string) =>
    part.row.querySelector<HTMLButtonElement>(
      `#page-font-setting button[data-value="${value}"]`,
    )!;
  const pressed = () =>
    [...part.row.querySelectorAll<HTMLElement>('#page-font-setting button')]
      .filter((each) => each.getAttribute('aria-pressed') === 'true')
      .map((each) => each.dataset.value);
  const family = part.row.querySelector<HTMLElement>('#page-family-setting')!;
  const options = () =>
    [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent,
    );
  return { part, choose, listFonts, button, pressed, family, options };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('familiesOf', () => {
  it('lists each usable family once, in order', () => {
    expect(
      familiesOf([
        { family: 'calibri' },
        { family: 'Arial' },
        { family: 'Arial' },
        { family: 'Bad"Name' },
        { family: 'Bahnschrift' },
      ]),
    ).toEqual(['Arial', 'Bahnschrift', 'calibri']);
  });

  it('stops at 2,000 families', () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({ family: `F${i}` }));
    expect(familiesOf(many)).toHaveLength(2000);
  });
});

describe('createPageFontChoice', () => {
  it('offers Sans, Serif, Mono and Installed, Sans first and chosen', () => {
    const { part, pressed, family } = setup();
    expect(
      [...part.row.querySelectorAll('#page-font-setting button')].map(
        (each) => each.textContent,
      ),
    ).toEqual(['Sans', 'Serif', 'Mono', 'Installed']);
    expect(pressed()).toEqual(['sans']);
    expect(family.hidden).toBe(true);
  });

  it('switches presets', () => {
    const { button, choose, pressed } = setup();
    button('mono').click();
    expect(choose).toHaveBeenLastCalledWith({ pageFont: 'mono' });
    expect(pressed()).toEqual(['mono']);
  });

  it('opens the list of installed fonts and uses the one picked', async () => {
    const { button, choose, family, options, listFonts, pressed } = setup();
    button('installed').click();
    expect(family.hidden).toBe(false);
    // Nothing chosen until a font is picked.
    expect(choose).not.toHaveBeenCalled();
    await tick();
    expect(listFonts).toHaveBeenCalledTimes(1);
    expect(options()).toEqual(['Arial', 'Calibri', 'Fira Sans']);
    [...document.querySelectorAll<HTMLElement>('[role="option"]')][2]!.click();
    expect(choose).toHaveBeenLastCalledWith({
      pageFont: 'installed',
      pageFamily: 'Fira Sans',
    });
    expect(pressed()).toEqual(['installed']);
    // Back to Sans and to Installed again returns to the same font.
    button('sans').click();
    button('installed').click();
    expect(choose).toHaveBeenLastCalledWith({
      pageFont: 'installed',
      pageFamily: 'Fira Sans',
    });
  });

  it('keeps a chosen font that this computer lacks, and says so', async () => {
    const { part, options } = setup({
      ...DEFAULT_APPEARANCE,
      pageFont: 'installed',
      pageFamily: 'Gone Sans',
    });
    const picker = part.row.querySelector<HTMLButtonElement>('#page-family')!;
    expect(picker.textContent).toContain('Gone Sans');
    expect(picker.textContent).not.toContain('not installed');
    picker.click();
    await tick();
    expect(options()[0]).toBe('Gone Sans (not installed)');
    expect(picker.value).toBe('Gone Sans');
  });

  it('says when the fonts cannot be read, and tries again on the next press', async () => {
    const listFonts = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValue(['Arial']);
    const { part, button } = setup(DEFAULT_APPEARANCE, listFonts);
    button('installed').click();
    await tick();
    expect(part.row.textContent).toContain(
      "Couldn't read this computer's fonts.",
    );
    const picker = part.row.querySelector<HTMLButtonElement>('#page-family')!;
    picker.click();
    await tick();
    expect(listFonts).toHaveBeenCalledTimes(2);
    expect(part.row.textContent).not.toContain("Couldn't read");
  });

  it('says it is reading fonts while the list loads', async () => {
    let answer: (families: string[]) => void = () => undefined;
    const { part, button } = setup(
      DEFAULT_APPEARANCE,
      vi.fn(() => new Promise<string[]>((resolve) => (answer = resolve))),
    );
    button('installed').click();
    expect(part.row.textContent).toContain('Reading fonts…');
    answer(['Arial']);
    await tick();
    expect(part.row.textContent).not.toContain('Reading fonts…');
  });

  it('hides the font row again when closed without a font picked', async () => {
    const { part, button, family } = setup();
    button('installed').click();
    await tick();
    expect(family.hidden).toBe(false);
    part.row.querySelector<HTMLButtonElement>('#page-family')!.click();
    expect(family.hidden).toBe(true);
  });

  it('adds Ctrl+K commands for the other presets', () => {
    const { part } = setup();
    expect(part.commands().map((command) => command.title)).toEqual([
      'Write pages in Serif',
      'Write pages in Mono',
    ]);
  });
});
