import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { blockState, stateText } from './block-state.ts';

const NOTES = '00000000-0000-4000-8000-0000000000aa';
const DB = '00000000-0000-4000-8000-000000000001';

const page = (more: Partial<Page>): Page => ({
  id: DB,
  parentId: null,
  title: 'Recipes',
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: true,
  projectId: null,
  updatedAt: '2026-12-12T00:00:00.000Z',
  ...more,
});

const state = (pages: Page[], trash?: Map<string, string>, id = DB) =>
  blockState({
    attrs: { databaseId: id, viewId: '' },
    pages,
    pageId: NOTES,
    trash,
  });

describe('what a database block shows', () => {
  it('asks for a database while it has none', () => {
    expect(state([], undefined, '')).toEqual({ kind: 'pick' });
  });

  it('shows a database, inline when it is a subpage of the page', () => {
    const inside = page({ parentId: NOTES });
    expect(state([inside])).toEqual({
      kind: 'database',
      page: inside,
      inline: true,
    });
    expect(state([page({})])).toMatchObject({ inline: false });
  });

  it('says why a database can’t show', () => {
    const plain = page({ isDatabase: false, title: '' });
    expect(stateText(state([plain]))).toBe(
      '“Untitled” is a page now, not a database.',
    );
    expect(stateText(state([]))).toBe('Loading…');
    expect(stateText(state([], new Map([[DB, 'Recipes']])))).toBe(
      '“Recipes” is in the trash.',
    );
    expect(stateText(state([], new Map()))).toBe('This database was deleted.');
  });
});
