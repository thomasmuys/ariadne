import { describe, expect, it } from 'vitest';
import {
  databaseBlockAttrs,
  databaseBlockFromHref,
  databaseBlockHref,
} from './database-block.ts';

const DB = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const VIEW = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';

describe('database block', () => {
  it('keeps only ids from stored attributes', () => {
    expect(databaseBlockAttrs({ databaseId: DB, viewId: 'table' })).toEqual({
      databaseId: DB,
      viewId: '',
    });
    expect(databaseBlockAttrs({ databaseId: 42 })).toEqual({
      databaseId: '',
      viewId: '',
    });
  });

  it('names the view in its link only when it has one', () => {
    expect(databaseBlockHref({ databaseId: DB, viewId: '' })).toBe(
      `ariadne:database?id=${DB}`,
    );
    expect(databaseBlockHref({ databaseId: DB, viewId: VIEW })).toBe(
      `ariadne:database?id=${DB}&view=${VIEW}`,
    );
  });

  it('reads its link back', () => {
    for (const attrs of [
      { databaseId: DB, viewId: '' },
      { databaseId: DB, viewId: VIEW },
    ]) {
      expect(databaseBlockFromHref(databaseBlockHref(attrs))).toEqual(attrs);
    }
    expect(
      databaseBlockFromHref(`ariadne:database?view=${VIEW}&id=${DB}`),
    ).toEqual({ databaseId: DB, viewId: VIEW });
  });

  it('refuses links that are not one, whole', () => {
    for (const href of [
      'ariadne:database',
      `ariadne:database?id=nope`,
      `ariadne:database?id=${DB}&view=nope`,
      `ariadne:database?id=${DB}&layout=board`,
      `ariadne:database?id=${DB}&id=${DB}`,
      `ariadne:databases?id=${DB}`,
      `ariadne:database?id=${DB}&view=${VIEW}${'&'.repeat(300)}`,
    ]) {
      expect(databaseBlockFromHref(href)).toBeUndefined();
    }
  });
});
