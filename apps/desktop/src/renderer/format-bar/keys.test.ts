import { describe, expect, it } from 'vitest';
import { matchesKey, nextControl } from './keys.ts';

describe('nextControl', () => {
  const controls = ['bold', 'italic', 'link'];

  it('moves with the arrows and wraps at the ends', () => {
    expect(nextControl(controls, 'bold', 'ArrowRight')).toBe('italic');
    expect(nextControl(controls, 'link', 'ArrowRight')).toBe('bold');
    expect(nextControl(controls, 'bold', 'ArrowLeft')).toBe('link');
  });

  it('jumps to the ends with Home and End, and ignores other keys', () => {
    expect(nextControl(controls, 'italic', 'Home')).toBe('bold');
    expect(nextControl(controls, 'italic', 'End')).toBe('link');
    expect(nextControl(controls, 'italic', 'Enter')).toBeUndefined();
  });
});

describe('matchesKey', () => {
  const event = (init: Partial<KeyboardEvent>) => ({
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  });

  it('reads Mod as Ctrl, or Cmd on macOS', () => {
    const press = event({
      key: 'K',
      code: 'KeyK',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(matchesKey(press, 'Mod-Shift-k', false)).toBe(true);
    expect(matchesKey(press, 'Mod-Shift-k', true)).toBe(false);
    expect(
      matchesKey(
        event({ key: 'k', code: 'KeyK', metaKey: true, shiftKey: true }),
        'Mod-Shift-k',
        true,
      ),
    ).toBe(true);
  });

  it('needs exactly the modifiers named', () => {
    expect(
      matchesKey(event({ key: 'k', ctrlKey: true }), 'Mod-Shift-k', false),
    ).toBe(false);
    expect(
      matchesKey(
        event({ key: 'b', ctrlKey: true, altKey: true }),
        'Mod-b',
        false,
      ),
    ).toBe(false);
  });

  it('finds a letter by its place when the layout types another', () => {
    expect(
      matchesKey(
        event({ key: '∫', code: 'KeyB', metaKey: true }),
        'Mod-b',
        true,
      ),
    ).toBe(true);
  });
});
