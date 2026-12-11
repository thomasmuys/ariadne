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
  start: Appearance = { accent: 'monochrome', contrast: 'standard' },
  setAppearance = vi.fn<(appearance: Appearance) => Promise<void>>(
    async () => undefined,
  ),
) {
  document.body.innerHTML =
    '<div id="colours"></div><button id="away">x</button>';
  const root = document.querySelector<HTMLElement>('#colours')!;
  const colours = fakeColours(start);
  const api = {
    setAppearance,
    getAppearance: vi.fn(async () => start),
  };
  const commands = createCommandRegistry(() => {});
  const part = createColourChoices(root, { api, colours, commands });
  const radio = (name: string, value: string) =>
    root.querySelector<HTMLInputElement>(
      `input[name="${name}"][value="${value}"]`,
    )!;
  const pick = (name: string, value: string) => {
    const input = radio(name, value);
    input.checked = true;
    input.dispatchEvent(new Event('change'));
  };
  return { root, api, colours, commands, part, radio, pick };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const checked = (root: HTMLElement, name: string) =>
  root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;

describe('createColourChoices', () => {
  it('offers the accents and contrast levels as labelled radio groups', () => {
    const { root } = setup({ accent: 'violet', contrast: 'high' });
    const groups = [...root.querySelectorAll('[role="radiogroup"]')];
    expect(
      groups.map(
        (g) =>
          document.getElementById(g.getAttribute('aria-labelledby')!)
            ?.textContent,
      ),
    ).toEqual(['Accent', 'Contrast']);
    const words = (name: string) =>
      [...root.querySelectorAll(`input[name="${name}"]`)].map(
        (input) => input.parentElement?.textContent,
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
    expect(checked(root, 'accent-setting')).toBe('violet');
    expect(checked(root, 'contrast-setting')).toBe('high');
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
    const { api, colours, pick } = setup({
      accent: 'monochrome',
      contrast: 'high',
    });
    pick('accent-setting', 'indigo');
    expect(colours.paint).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'high',
    });
    expect(api.setAppearance).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'high',
    });
    pick('contrast-setting', 'standard');
    expect(api.setAppearance).toHaveBeenLastCalledWith({
      accent: 'indigo',
      contrast: 'standard',
    });
  });

  it('paints what is in force again when saving fails', async () => {
    const start: Appearance = { accent: 'blue', contrast: 'standard' };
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
    expect(checked(root, 'accent-setting')).toBe('blue');
  });

  it('holds a change from another window while a choice has focus', () => {
    const { root, colours, radio } = setup();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    radio('accent-setting', 'monochrome').focus();
    colours.paint({ accent: 'orange', contrast: 'standard' });
    expect(checked(root, 'accent-setting')).toBe('monochrome');
    document.querySelector<HTMLElement>('#away')!.focus();
    expect(checked(root, 'accent-setting')).toBe('orange');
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
