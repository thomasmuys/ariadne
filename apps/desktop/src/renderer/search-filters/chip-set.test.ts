import { describe, expect, it } from 'vitest';
import { ChipSet } from './chip-set.ts';

const garden = { id: 'p-garden', name: 'Garden' };

describe('ChipSet', () => {
  it('keeps chips in the order they were set, a set one moving last', () => {
    const set = new ChipSet();
    set.set({ kind: 'page', project: garden });
    set.set({ kind: 'task' });
    expect(set.order).toEqual(['project', 'kind']);
    expect(set.filters).toEqual({ kind: 'task', project: garden });
  });

  it('puts back the chip taken off last while the box is unchanged', () => {
    const set = new ChipSet();
    set.set({ kind: 'mail' });
    set.set({ project: garden });
    set.take('kind', 'plan');
    expect(set.filters).toEqual({ project: garden });
    expect(set.undo('plan and more')).toBeUndefined();
    expect(set.undo('plan')).toBe('kind');
    expect(set.filters).toEqual({ kind: 'mail', project: garden });
    expect(set.order).toEqual(['project', 'kind']);
    // Once only.
    expect(set.undo('plan')).toBeUndefined();
  });

  it('forgets everything when cleared', () => {
    const set = new ChipSet();
    set.set({ kind: 'web' });
    set.take('kind', '');
    set.clear();
    expect(set.undo('')).toBeUndefined();
    expect(set.filters).toEqual({});
  });
});
