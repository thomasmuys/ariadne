// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { icon, iconButton, setIcon } from './icons.ts';

describe('icons', () => {
  it('draws a decorative icon that screen readers skip', () => {
    const svg = icon('back');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.querySelector('path')?.getAttribute('d')).toBeTruthy();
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
