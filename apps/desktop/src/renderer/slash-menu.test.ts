// @vitest-environment happy-dom
import { SLASH_COMMANDS, type SuggestQuery } from '@ariadne/editor';
import { describe, expect, it, vi } from 'vitest';
import { createSlashMenu } from './slash-menu.ts';

const query = (text: string): SuggestQuery => ({
  query: text,
  range: { from: 1, to: 1 + text.length + 1 },
  rect: { left: 0, top: 0, bottom: 10 },
});

const key = (name: string) => new KeyboardEvent('keydown', { key: name });

describe('slash menu', () => {
  it('filters as you type and picks with the keyboard', () => {
    const root = document.createElement('ul');
    const choose = vi.fn();
    const menu = createSlashMenu({
      root,
      commands: () => SLASH_COMMANDS,
      choose,
    });
    menu.onQuery(query(''));
    expect(root.querySelectorAll('li')).toHaveLength(SLASH_COMMANDS.length);
    menu.onQuery(query('head'));
    const rows = [...root.querySelectorAll('li')].map((li) => li.textContent);
    expect(rows).toEqual([
      'Heading 1 Large section title',
      'Heading 2 Medium section title',
      'Heading 3 Small section title',
    ]);
    expect(menu.onKey(key('ArrowDown'))).toBe(true);
    expect(menu.onKey(key('Enter'))).toBe(true);
    expect(choose).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'heading2' }),
      expect.objectContaining({ query: 'head' }),
    );
    expect(root.hidden).toBe(true);
  });

  it('gets out of the way when nothing matches', () => {
    const root = document.createElement('ul');
    const menu = createSlashMenu({
      root,
      commands: () => SLASH_COMMANDS,
      choose: () => {},
    });
    menu.onQuery(query('usr'));
    expect(root.hidden).toBe(true);
    // Enter is the editor's again: a new line, not a choice.
    expect(menu.onKey(key('Enter'))).toBe(false);
  });
});
