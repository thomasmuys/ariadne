// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createEmptyState } from './empty-state.ts';

describe('empty state', () => {
  it('says what goes here and runs its action', () => {
    const run = vi.fn();
    const empty = createEmptyState({
      text: 'No runs yet.',
      action: { label: 'New run', run },
      compact: true,
    });
    expect(empty.element.className).toBe('empty-state compact');
    expect(empty.element.querySelector('p')?.textContent).toBe('No runs yet.');
    empty.button!.click();
    expect(run).toHaveBeenCalledOnce();
    empty.show(false);
    expect(empty.element.hidden).toBe(true);
  });

  it('has no button when a field above already adds items', () => {
    const empty = createEmptyState({ text: 'No tasks yet.' });
    expect(empty.button).toBeUndefined();
    expect(empty.element.querySelector('button')).toBeNull();
  });
});
