// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Appearance } from '../../appearance.ts';
import { createCommandRegistry } from '../commands/registry.ts';
import { createColourChoices } from './colour-choices.ts';
import type { ThemeColours } from './theme-colours.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve));

/** A stand-in for the painter: remembers what it painted. */
function fakeColours(start: Appearance) {
  let now = start;
  const listeners = new Set<(appearance: Appearance) => void>();
  const colours: ThemeColours = {
    current: () => now,
    paint: vi.fn((appearance: Appearance) => {
      now = appearance;
      for (const listener of listeners) listener(appearance);
    }),
    settle(appearance: Appearance) {
      colours.paint(appearance);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return colours;
}

function setup(
  start: Appearance = {
    accent: 'monochrome',
    contrast: 'standard',
    pageFont: 'sans',
    pageFamily: '',
  },
  setAppearance = vi.fn<(appearance: Appearance) => Promise<void>>(
    async () => undefined,
  ),
) {
  document.body.innerHTML = '<div id="colours"></div>';
  const root = document.querySelector<HTMLElement>('#colours')!;
  const colours = fakeColours(start);
  const api = {
    setAppearance,
    getAppearance: vi.fn(async () => start),
  };
  const commands = createCommandRegistry(() => {});
  const part = createColourChoices(root, { api, colours, commands });
  const pick = (row: string, value: string) =>
    root
      .querySelector<HTMLButtonElement>(
        `#${row} button[data-value="${value}"]`,
      )!
      .click();
  return { root, api, colours, commands, part, pick };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const pressed = (root: HTMLElement, row: string) =>
  [...root.querySelectorAll<HTMLElement>(`#${row} button`)]
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.dataset.value);

describe('createColourChoices', () => {
  it('offers the accents and contrast levels as labelled segmented controls', () => {
    const { root } = setup({
      accent: 'violet',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    const groups = [...root.querySelectorAll('.segmented[role="group"]')];
    expect(
      groups.map(
        (group) =>
          document.getElementById(group.getAttribute('aria-labelledby')!)
            ?.textContent,
      ),
    ).toEqual(['Accent', 'Contrast', 'Text size', 'Page font']);
    const words = (row: string) =>
      [...root.querySelectorAll(`#${row} button`)].map(
        (button) => button.textContent,
      );
    expect(words('accent-setting')).toEqual([
      'Monochrome',
      'Indigo',
      'Blue',
      'Violet',
      'Orange',
      'Rose',
    ]);
    expect(words('contrast-setting')).toEqual(['Standard', 'High']);
    expect(pressed(root, 'accent-setting')).toEqual(['violet']);
    expect(pressed(root, 'contrast-setting')).toEqual(['high']);
    expect(words('page-font-setting')).toEqual([
      'Sans',
      'Serif',
      'Mono',
      'Installed',
    ]);
    expect(pressed(root, 'page-font-setting')).toEqual(['sans']);
  });

  it('shows text size changes from the host, buttons and palette', () => {
    const { root, colours, pick, commands, api } = setup();
    colours.paint({ ...colours.current(), textSize: 'large' });
    expect(pressed(root, 'text-size-setting')).toEqual(['large']);
    pick('text-size-setting', 'small');
    expect(api.setAppearance).toHaveBeenCalledWith(
      expect.objectContaining({ textSize: 'small' }),
    );
    commands
      .list()
      .find((command) => command.title === 'Set page text size to Standard')
      ?.run();
    expect(pressed(root, 'text-size-setting')).toEqual(['standard']);
  });

  it('switches the page font from the row and from Ctrl+K', () => {
    const { root, api, commands, pick } = setup();
    pick('page-font-setting', 'serif');
    expect(api.setAppearance).toHaveBeenLastCalledWith({
      accent: 'monochrome',
      contrast: 'standard',
      pageFont: 'serif',
      pageFamily: '',
    });
    expect(pressed(root, 'page-font-setting')).toEqual(['serif']);
    commands
      .list()
      .find((command) => command.title === 'Write pages in Sans')
      ?.run();
    expect(pressed(root, 'page-font-setting')).toEqual(['sans']);
  });

  it('colours the swatches only once the section shows', () => {
    const { root, part } = setup();
    const dot = root.querySelector<HTMLElement>('.accent-swatch')!;
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    expect(dot.style.getPropertyValue('--swatch-light')).toBe('');
    part.show();
    expect(dot.style.getPropertyValue('--swatch-light')).toMatch(/^#/);
    expect(dot.style.getPropertyValue('--swatch-dark')).toMatch(/^#/);
  });

  it('paints a choice at once and saves it with the other field kept', () => {
    const { root, api, colours, pick } = setup({
      accent: 'monochrome',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    pick('accent-setting', 'indigo');
    expect(colours.paint).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    expect(api.setAppearance).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    expect(pressed(root, 'accent-setting')).toEqual(['indigo']);
    pick('contrast-setting', 'standard');
    expect(api.setAppearance).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'standard',
      pageFont: 'sans',
      pageFamily: '',
    });
  });

  it('paints what is in force again when saving fails', async () => {
    const start: Appearance = {
      accent: 'blue',
      contrast: 'standard',
      pageFont: 'sans',
      pageFamily: '',
    };
    const { root, colours, pick } = setup(
      start,
      vi.fn(async () => {
        throw new Error('gone');
      }),
    );
    pick('accent-setting', 'rose');
    await tick();
    await tick();
    expect(colours.current()).toEqual(start);
    expect(pressed(root, 'accent-setting')).toEqual(['blue']);
  });

  it('shows a change from another window without moving focus', () => {
    const { root, colours } = setup();
    const focused = root.querySelector<HTMLButtonElement>(
      '#accent-setting button[data-value="monochrome"]',
    )!;
    focused.focus();
    colours.paint({
      accent: 'orange',
      contrast: 'standard',
      pageFont: 'sans',
      pageFamily: '',
    });
    expect(pressed(root, 'accent-setting')).toEqual(['orange']);
    expect(document.activeElement).toBe(focused);
  });

  it('adds palette commands for the other accents and for contrast', () => {
    const { commands, colours } = setup();
    const titles = () => commands.list().map((command) => command.title);
    expect(titles()).toContain('Switch accent to Indigo');
    expect(titles()).not.toContain('Switch accent to Monochrome');
    expect(titles()).toContain('Turn on high contrast');
    commands
      .list()
      .find((command) => command.title === 'Turn on high contrast')
      ?.run();
    expect(colours.current().contrast).toBe('high');
    expect(titles()).toContain('Turn off high contrast');
  });
});
