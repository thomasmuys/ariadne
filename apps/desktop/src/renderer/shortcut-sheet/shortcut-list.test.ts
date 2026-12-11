import { describe, expect, it, vi } from 'vitest';
import type { Command } from '../commands/registry.ts';
import { keyCaps, shortcutGroups } from './shortcut-list.ts';

const command = (title: string, key?: Command['key']): Command => ({
  id: title,
  title,
  ...(key ? { key } : {}),
  run: vi.fn(),
});

const group = (groups: ReturnType<typeof shortcutGroups>, title: string) =>
  groups.find((candidate) => candidate.title === title)?.entries ?? [];

describe('shortcutGroups', () => {
  it('lists every command with a key under Anywhere, by name', () => {
    const groups = shortcutGroups({
      commands: [
        command('Open Today', 'd'),
        command('New page'),
        command('Ask AI', 'j'),
      ],
      mac: false,
      capture: undefined,
    });
    const anywhere = group(groups, 'Anywhere');
    expect(anywhere.map((entry) => entry.keys)).toEqual([
      ['Mod-k'],
      ['Mod-j'],
      ['Mod-d'],
      ['Mod-\\'],
      ['Alt-ArrowLeft', 'Alt-ArrowRight'],
      ['F1'],
      ['Mod-n'],
      ['Mod-Shift-n'],
      ['Mod-,'],
      ['Alt', 'F10'],
      [],
      ['Escape'],
    ]);
    expect(anywhere[1]?.what).toBe('Ask AI');
    expect(anywhere[5]?.what).toBe('Open Help');
    // A command without a key isn't listed; New page only with the menu's key.
    expect(
      anywhere
        .filter((entry) => entry.what === 'New page')
        .map((entry) => entry.keys),
    ).toEqual([['Mod-n']]);
  });

  it('shows the quick capture hotkey, and says when it is off or taken', () => {
    const capture = (status: 'on' | 'taken' | 'off') =>
      group(
        shortcutGroups({
          commands: [],
          mac: false,
          capture: {
            accelerator: status === 'off' ? null : 'Alt+Shift+Space',
            label: status === 'off' ? '' : 'Alt+Shift+Space',
            status,
          },
        }),
        'Anywhere',
      ).find((entry) => entry.change === 'capture');
    expect(capture('on')?.keys).toEqual(['Alt-Shift-Space']);
    expect(capture('taken')).toMatchObject({
      keys: [],
      what: 'Quick capture: add a note or task from any app (another app holds Alt+Shift+Space)',
    });
    expect(capture('off')?.what).toContain('(no shortcut set)');
  });

  it('gives the browser its macOS keys for back and forward', () => {
    const back = (mac: boolean) =>
      group(
        shortcutGroups({ commands: [], mac, capture: undefined }),
        'Browser',
      ).find((entry) => entry.what === 'Back')?.keys;
    expect(back(false)).toEqual(['Alt-ArrowLeft']);
    expect(back(true)).toEqual(['Mod-[']);
  });

  it('lists going back and forward between views anywhere, with the same keys', () => {
    const keys = (mac: boolean) =>
      group(
        shortcutGroups({ commands: [], mac, capture: undefined }),
        'Anywhere',
      ).find((entry) => entry.what === 'Go back, go forward')?.keys;
    expect(keys(false)).toEqual(['Alt-ArrowLeft', 'Alt-ArrowRight']);
    expect(keys(true)).toEqual(['Mod-[', 'Mod-]']);
  });

  it('names the zoom keys as single key caps', () => {
    expect(keyCaps('Mod-Minus', false)).toEqual(['Ctrl', '−']);
    expect(keyCaps('Mod-Plus', true)).toEqual(['⌘', '+']);
  });

  it('lists the table keys the editor binds', () => {
    const tables = group(
      shortcutGroups({ commands: [], mac: false, capture: undefined }),
      'Tables',
    );
    expect(tables).toContainEqual({
      keys: ['Mod-Alt-ArrowDown'],
      what: 'Add a row below',
    });
  });
});

describe('keyCaps', () => {
  it('names each key as it reads on the platform', () => {
    expect(keyCaps('Mod-Alt-ArrowUp', false)).toEqual(['Ctrl', 'Alt', '↑']);
    expect(keyCaps('Mod-Alt-ArrowUp', true)).toEqual(['⌘', '⌥', '↑']);
    expect(keyCaps('Mod-Shift-b', false)).toEqual(['Ctrl', 'Shift', 'B']);
    expect(keyCaps('Mod-/', true)).toEqual(['⌘', '/']);
    expect(keyCaps('Mod-Click', false)).toEqual(['Ctrl', 'click']);
    expect(keyCaps('Escape', false)).toEqual(['Esc']);
    // Quick capture's Electron accelerators.
    expect(keyCaps('Control-Shift-Space', true)).toEqual(['⌃', '⇧', 'Space']);
    expect(keyCaps('Command-Shift-K', true)).toEqual(['⌘', '⇧', 'K']);
    expect(keyCaps('Super-Alt-N', false)).toEqual(['Win', 'Alt', 'N']);
  });
});
