import { describe, expect, it } from 'vitest';
import { tableKeyAction, type TableKeyContext } from './table-keys.ts';

const on = (
  column = 'p1',
  checkbox = false,
  selecting = false,
): TableKeyContext => ({
  at: { row: 2, column: 1 },
  last: { row: 4, column: 3 },
  column,
  checkbox,
  selecting,
});
const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});

describe('table keys', () => {
  it('moves with the arrows, J and K, kept inside the table', () => {
    const at = (key: string, more = {}) => {
      const action = tableKeyAction(press(key, more), on());
      return action?.kind === 'move' ? action.to : action;
    };
    expect(at('ArrowDown')).toEqual({ row: 3, column: 1 });
    expect(at('j')).toEqual({ row: 3, column: 1 });
    expect(at('k')).toEqual({ row: 1, column: 1 });
    expect(at('ArrowLeft')).toEqual({ row: 2, column: 0 });
    expect(at('Home')).toEqual({ row: 2, column: 0 });
    expect(at('End')).toEqual({ row: 2, column: 3 });
    expect(at('Home', { ctrlKey: true })).toEqual({ row: 0, column: 1 });
    expect(at('End', { metaKey: true })).toEqual({ row: 4, column: 1 });
    expect(at('PageDown')).toEqual({ row: 4, column: 1 });
    expect(at('PageUp')).toEqual({ row: 0, column: 1 });
    // Shift and a move pick rows (#998); Ctrl+J is someone else's.
    expect(at('ArrowRight', { shiftKey: true })).toBeUndefined();
    expect(at('j', { ctrlKey: true })).toBeUndefined();
  });

  it('selects rows with Shift+Space, X, Shift+Up and Down, and Ctrl+A', () => {
    const act = (key: string, more = {}, context = on()) =>
      tableKeyAction(press(key, more), context);
    expect(act(' ', { shiftKey: true })).toEqual({ kind: 'select' });
    expect(act('x', {}, on('title'))).toEqual({ kind: 'select' });
    expect(act('X', { shiftKey: true })).toBeUndefined();
    expect(act('ArrowDown', { shiftKey: true })).toEqual({
      kind: 'selectTo',
      to: { row: 3, column: 1 },
    });
    expect(act('ArrowUp', { shiftKey: true })).toEqual({
      kind: 'selectTo',
      to: { row: 1, column: 1 },
    });
    expect(act('a', { ctrlKey: true })).toEqual({ kind: 'selectAll' });
    expect(act('a', { metaKey: true })).toEqual({ kind: 'selectAll' });
    // Ctrl+Z only while there is a change here to undo.
    expect(act('z', { ctrlKey: true })).toBeUndefined();
    const undoable = { ...on(), undoable: true };
    expect(act('z', { ctrlKey: true }, undoable)).toEqual({ kind: 'undo' });
    expect(act('z', { ctrlKey: true, shiftKey: true })).toBeUndefined();
    // Escape clears a selection first, then closes or leaves.
    expect(act('Escape', {}, on('p1', false, true))).toEqual({
      kind: 'clearSelection',
    });
    expect(act('Escape')).toEqual({ kind: 'leave' });
  });

  it('opens from the title, edits elsewhere, and peeks with Space', () => {
    const kind = (key: string, context = on(), more = {}) =>
      tableKeyAction(press(key, more), context)?.kind;
    expect(kind('Enter', on('title'))).toBe('open');
    expect(kind('Enter')).toBe('edit');
    expect(kind('F2', on('title'))).toBe('edit');
    expect(kind(' ')).toBe('peek');
    expect(kind(' ', on('p1', true))).toBe('edit');
    expect(kind('Delete')).toBe('clear');
    expect(kind('Backspace', on('title'))).toBeUndefined();
    expect(kind('Escape')).toBe('leave');
    expect(kind('F10', on(), { shiftKey: true })).toBe('menu');
    expect(kind('ContextMenu', on('title'))).toBeUndefined();
    // Letters don't start an edit: J and K move instead.
    expect(kind('a')).toBeUndefined();
  });
});
