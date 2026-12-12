import type { SharedEntry } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  crumbs,
  itemsText,
  keepPicked,
  listKey,
  NOTHING_PICKED,
  parentOf,
  pickAll,
  pickOnly,
  pickRange,
  pictureName,
  rowAfter,
  rowName,
  togglePick,
} from './list-state.ts';

const entry = (
  name: string,
  kind: SharedEntry['kind'] = 'file',
): SharedEntry => ({
  name,
  path: `/s/${name}`,
  kind,
  ...(kind === 'file' ? { size: 2048 } : {}),
  addedAt: '2026-12-12T10:00:00.000Z',
  new: false,
});
const rows = ['a', 'b', 'c', 'd'].map((name) => entry(name));

describe('the path above the list', () => {
  it('names each folder from the shared folder down, on any system', () => {
    expect(
      crumbs(
        '/home/t/Documents/Ariadne/Game',
        '/home/t/Documents/Ariadne/Game/shots/June',
      ),
    ).toEqual([
      { name: 'Game', path: '/home/t/Documents/Ariadne/Game' },
      { name: 'shots', path: '/home/t/Documents/Ariadne/Game/shots' },
      { name: 'June', path: '/home/t/Documents/Ariadne/Game/shots/June' },
    ]);
    expect(crumbs('C:\\Users\\t\\Game', 'C:\\Users\\t\\Game\\shots')).toEqual([
      { name: 'Game', path: 'C:\\Users\\t\\Game' },
      { name: 'shots', path: 'C:\\Users\\t\\Game\\shots' },
    ]);
    expect(parentOf('/s', '/s/shots/June')).toBe('/s/shots');
    expect(parentOf('/s', '/s')).toBeUndefined();
  });
});

describe('what rows say', () => {
  it('names a row with its size and whether it is new', () => {
    expect(rowName(entry('report.pdf'))).toBe('report.pdf, 2 KB');
    expect(rowName({ ...entry('shots', 'folder'), new: true })).toBe(
      'shots, folder, new',
    );
  });

  it('names one item by its name and more by their count', () => {
    expect(itemsText([entry('a.md')])).toBe('a.md');
    expect(itemsText(rows)).toBe('4 items');
  });

  it('names a pasted picture the way macOS names screenshots', () => {
    expect(pictureName(new Date(2026, 11, 12, 9, 4, 5))).toBe(
      'Screenshot 2026-12-12 at 09.04.05',
    );
  });
});

describe('picking rows', () => {
  it('picks one, toggles more, and picks a range from the anchor', () => {
    let picked = pickOnly('/s/b');
    picked = togglePick(picked, '/s/d');
    expect([...picked.paths]).toEqual(['/s/b', '/s/d']);
    picked = pickRange(rows, pickOnly('/s/b'), '/s/d');
    expect([...picked.paths]).toEqual(['/s/b', '/s/c', '/s/d']);
    picked = pickRange(rows, picked, '/s/a');
    expect([...picked.paths]).toEqual(['/s/a', '/s/b']);
    expect(pickAll(rows, NOTHING_PICKED).paths.size).toBe(4);
  });

  it('moves the keys within the list', () => {
    expect(rowAfter(rows, undefined, 1)).toBe('/s/a');
    expect(rowAfter(rows, '/s/b', 1)).toBe('/s/c');
    expect(rowAfter(rows, '/s/b', -Infinity)).toBe('/s/a');
    expect(rowAfter(rows, '/s/d', 1)).toBe('/s/d');
    expect(rowAfter([], undefined, 1)).toBeUndefined();
  });

  it('drops picked rows that are no longer listed', () => {
    const kept = keepPicked(
      rows.slice(0, 2),
      togglePick(pickOnly('/s/a'), '/s/d'),
    );
    expect([...kept.paths]).toEqual(['/s/a']);
    expect(kept.cursor).toBeUndefined();
  });
});

describe('keys in the list', () => {
  const press = (
    key: string,
    mods: Partial<{ mod: boolean; shift: boolean; alt: boolean }> = {},
  ) => listKey({ key, mod: false, shift: false, alt: false, ...mods })?.kind;

  it('reads the keys file managers use', () => {
    expect(
      listKey({ key: 'ArrowDown', mod: false, shift: true, alt: false }),
    ).toEqual({
      kind: 'move',
      step: 1,
      extend: true,
    });
    expect(press('Enter')).toBe('open');
    expect(press('Enter', { shift: true })).toBe('reveal');
    expect(press('Backspace')).toBe('up');
    expect(press('ArrowUp', { alt: true })).toBe('up');
    expect(press('F2')).toBe('rename');
    expect(press('Delete')).toBe('delete');
    expect(press('Backspace', { mod: true })).toBe('delete');
    expect(press('n', { mod: true, alt: true })).toBe('newFolder');
    expect(press('N', { mod: true, shift: true })).toBeUndefined();
    expect(press('a', { mod: true })).toBe('all');
    expect(press(' ', { mod: true })).toBe('toggle');
    expect(press('x')).toBeUndefined();
    expect(press('c', { mod: true })).toBeUndefined();
  });
});
