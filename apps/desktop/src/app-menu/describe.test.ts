import { describe, expect, it } from 'vitest';
import {
  acceleratorLabel,
  describeMenu,
  plainLabel,
  type MenuItemLike,
} from './describe.ts';

const item = (over: Partial<MenuItemLike>): MenuItemLike => ({
  id: 'x',
  label: 'X',
  type: 'normal',
  enabled: true,
  visible: true,
  ...over,
});
const separator = item({ id: '', type: 'separator' });

describe('describeMenu', () => {
  it('lists items with their keys in words, and submenus inside them', () => {
    const entries = describeMenu(
      [
        item({ id: 'new', label: 'New page', accelerator: 'CmdOrCtrl+N' }),
        separator,
        item({
          id: 'edit',
          label: 'Edit',
          type: 'submenu',
          submenu: {
            items: [item({ id: 'undo', label: 'Undo', enabled: false })],
          },
        }),
      ],
      false,
    );
    expect(entries).toEqual([
      {
        kind: 'item',
        id: 'new',
        label: 'New page',
        keys: 'Ctrl N',
        enabled: true,
      },
      { kind: 'separator' },
      {
        kind: 'submenu',
        id: 'edit',
        label: 'Edit',
        items: [{ kind: 'item', id: 'undo', label: 'Undo', enabled: false }],
      },
    ]);
  });

  it('leaves out hidden items, empty submenus and separators with nothing between', () => {
    const entries = describeMenu(
      [
        separator,
        item({ id: 'a', label: 'A' }),
        separator,
        item({ id: 'hidden', visible: false }),
        separator,
        item({ id: 'empty', type: 'submenu', submenu: { items: [] } }),
        item({ id: 'b', label: 'B' }),
        separator,
      ],
      false,
    );
    expect(entries.map((entry) => entry.kind)).toEqual([
      'item',
      'separator',
      'item',
    ]);
  });
});

describe('plainLabel', () => {
  it('drops access-key marks and keeps a doubled ampersand as one', () => {
    expect(plainLabel('&File')).toBe('File');
    expect(plainLabel('Tom && Jerry')).toBe('Tom & Jerry');
    expect(plainLabel('Plain')).toBe('Plain');
  });
});

describe('acceleratorLabel', () => {
  it('writes keys as the app shows them on Windows and Linux', () => {
    expect(acceleratorLabel('CmdOrCtrl+Shift+N', false)).toBe('Ctrl Shift N');
    expect(acceleratorLabel('Shift+CmdOrCtrl+R', false)).toBe('Ctrl Shift R');
    expect(acceleratorLabel('CmdOrCtrl+Plus', false)).toBe('Ctrl +');
    expect(acceleratorLabel('Alt+Left', false)).toBe('Alt Left');
    expect(acceleratorLabel('F11', false)).toBe('F11');
    expect(acceleratorLabel('CmdOrCtrl+,', false)).toBe('Ctrl ,');
  });

  it('uses the symbols and order of macOS there', () => {
    expect(acceleratorLabel('CmdOrCtrl+Shift+N', true)).toBe('⇧⌘N');
    expect(acceleratorLabel('Alt+Cmd+I', true)).toBe('⌥⌘I');
    expect(acceleratorLabel('Ctrl+Cmd+F', true)).toBe('⌃⌘F');
  });
});
