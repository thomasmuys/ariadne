// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ICON_PATHS } from './icon-paths.ts';
import { icon, iconButton, setIcon, type IconName } from './icons.ts';

describe('icons', () => {
  it('draws a decorative icon that screen readers skip', () => {
    const svg = icon('back');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.querySelector('path')?.getAttribute('d')).toBeTruthy();
  });

  it('draws every icon from the one set, in its 24 × 24 box', () => {
    const names = Object.keys(ICON_PATHS) as IconName[];
    // The names the redesign's views need (navigation, status, priority,
    // toolbars) are all there.
    expect(names).toEqual(
      expect.arrayContaining([
        'home',
        'inbox',
        'today',
        'upcoming',
        'chat',
        'agents',
        'mail',
        'browser',
        'tasks',
        'pages',
        'search',
        'statusTodo',
        'statusDoing',
        'statusDone',
        'statusCancelled',
        'priorityNone',
        'priorityLow',
        'priorityMedium',
        'priorityHigh',
        'priorityUrgent',
        'calendar',
        'filter',
        'display',
        'plus',
        'more',
      ]),
    );
    for (const name of names) {
      const svg = icon(name);
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      const paths = [...svg.querySelectorAll('path')];
      expect(paths.length, name).toBe(ICON_PATHS[name].length);
      for (const path of paths) {
        // Each shape starts with its own move to a point (x and y), so none
        // lands elsewhere.
        const tokens =
          path.getAttribute('d')?.match(/[A-Za-z]|-?(\d*\.)?\d+/g) ?? [];
        expect(tokens[0], name).toMatch(/^[Mm]$/);
        expect(
          tokens.slice(1, 3).every((t) => /\d/.test(t)),
          name,
        ).toBe(true);
      }
    }
  });

  it('fills an icon only when asked', () => {
    expect(icon('star').classList.contains('filled')).toBe(false);
    expect(icon('star', 'filled').classList.contains('filled')).toBe(true);
  });

  it('names an icon button and gives it the same words as a tooltip', () => {
    const plain = iconButton('plus', 'New tab');
    expect(plain.type).toBe('button');
    expect(plain.getAttribute('aria-label')).toBe('New tab');
    expect(plain.title).toBe('New tab');
    expect(iconButton('plus', 'New tab', 'Ctrl+T').title).toBe(
      'New tab (Ctrl+T)',
    );
  });

  it('swaps the glyph only when it changes', () => {
    const target = iconButton('reload', 'Reload', 'Ctrl+R');
    const glyph = target.firstElementChild;
    setIcon(target, 'reload', 'Reload', 'Ctrl+R');
    expect(target.firstElementChild).toBe(glyph);
    setIcon(target, 'stop', 'Stop');
    expect(target.firstElementChild).not.toBe(glyph);
    expect(target.getAttribute('aria-label')).toBe('Stop');
    expect(target.title).toBe('Stop');
  });
});
