// @vitest-environment happy-dom
import type { TrashedPage } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTrashView, daysLeft } from './trash-view.ts';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');

const item = (id: string, title: string, subpages = 0): TrashedPage => ({
  id,
  title,
  projectId: null,
  trashedAt: '2026-12-07T12:00:00.000Z',
  subpages,
});

/** A fake host with a trash; `hold` keeps the next answers until released. */
function setup(initial: TrashedPage[]) {
  document.body.innerHTML = '<details id="trash" open></details>';
  const root = document.querySelector<HTMLDetailsElement>('#trash')!;
  let trash = [...initial];
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    const { id } = (params ?? {}) as { id?: string };
    switch (method) {
      case 'pages.listTrash':
        return structuredClone(trash);
      case 'pages.untrash':
        trash = trash.filter((t) => t.id !== id);
        return { restored: [] };
      case 'pages.deleteForever':
        trash = trash.filter((t) => t.id !== id);
        return { deleted: [id] };
      case 'pages.emptyTrash': {
        const deleted = trash.map((t) => t.id);
        trash = [];
        return { deleted };
      }
    }
    throw new Error(`Unexpected ${method}`);
  });
  const onRestored = vi.fn(async () => undefined);
  const onError = vi.fn();
  const view = createTrashView({
    root,
    api: { call: call as never },
    onRestored,
    onError,
    now: () => NOW,
  });
  view.setConnected(true);
  const titles = () =>
    [...root.querySelectorAll('.trash-item .label')].map((e) => e.textContent);
  const buttonOf = (id: string, text: string) =>
    [
      ...root.querySelectorAll<HTMLButtonElement>(
        `.trash-item[data-id="${id}"] button`,
      ),
    ].find((b) => b.textContent?.startsWith(text))!;
  const emptyButton = () =>
    root.querySelector<HTMLButtonElement>('.trash-empty')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    root,
    view,
    call,
    onRestored,
    onError,
    titles,
    buttonOf,
    emptyButton,
    settle,
  };
}

afterEach(() => vi.useRealTimers());

describe('trash view', () => {
  it('lists trashed pages with their subpages and time left', async () => {
    const t = setup([item(A, 'Plans', 2), item(B, '')]);
    await t.view.refresh();
    expect(t.titles()).toEqual(['Plans', 'Untitled']);
    expect(t.root.querySelector('.trash-meta')?.textContent).toBe(
      'With 2 subpages · 28 days left',
    );
    expect(t.root.querySelector('summary')?.textContent).toBe('Trash (2)');
    expect(t.buttonOf(A, 'Restore').getAttribute('aria-label')).toBe(
      'Restore, Plans',
    );
  });

  it('shows the empty state in place of the list and Empty trash', async () => {
    const t = setup([]);
    await t.view.refresh();
    const none = t.root.querySelector<HTMLElement>('.empty-state')!;
    expect(none.hidden).toBe(false);
    expect(none.textContent).toBe(
      'Nothing in the trash. Pages you delete stay here for 30 days.',
    );
    expect(t.emptyButton().hidden).toBe(true);
    expect(t.root.querySelector<HTMLElement>('.trash-note')!.hidden).toBe(true);
  });

  it('swaps the list for the empty state when the last page leaves', async () => {
    const t = setup([item(A, 'Plans')]);
    await t.view.refresh();
    const none = t.root.querySelector<HTMLElement>('.empty-state')!;
    expect(none.hidden).toBe(true);
    expect(t.emptyButton().hidden).toBe(false);
    t.emptyButton().focus();
    t.buttonOf(A, 'Restore').click();
    expect(none.hidden).toBe(false);
    expect(t.emptyButton().hidden).toBe(true);
    // Focus stays in the section instead of falling to the page.
    expect(document.activeElement).toBe(t.root.querySelector('summary'));
  });

  it('restores a page and tells the window', async () => {
    const t = setup([item(A, 'Plans'), item(B, 'Notes')]);
    await t.view.refresh();
    t.buttonOf(A, 'Restore').click();
    // Hidden at once, before the host answers.
    expect(t.titles()).toEqual(['Notes']);
    await t.settle();
    await t.settle();
    expect(t.call).toHaveBeenCalledWith('pages.untrash', { id: A });
    expect(t.onRestored).toHaveBeenCalled();
    expect(t.titles()).toEqual(['Notes']);
  });

  it('deletes forever only on a second press', async () => {
    vi.useFakeTimers();
    const t = setup([item(A, 'Plans')]);
    await t.view.refresh();
    const remove = t.buttonOf(A, 'Delete forever');
    remove.click();
    expect(remove.textContent).toBe('Delete forever?');
    expect(remove.getAttribute('aria-label')).toBe('Delete forever? Plans');
    expect(t.call).not.toHaveBeenCalledWith('pages.deleteForever', {
      id: A,
    });
    // The question goes away by itself.
    vi.advanceTimersByTime(3000);
    expect(remove.textContent).toBe('Delete forever');
    remove.click();
    remove.click();
    await vi.runAllTimersAsync();
    expect(t.call).toHaveBeenCalledWith('pages.deleteForever', { id: A });
    expect(t.titles()).toEqual([]);
  });

  it('empties the trash on a second press', async () => {
    const t = setup([item(A, 'Plans'), item(B, 'Notes')]);
    await t.view.refresh();
    t.emptyButton().click();
    expect(t.emptyButton().textContent).toBe('Empty trash?');
    t.emptyButton().click();
    await t.settle();
    await t.settle();
    expect(t.call).toHaveBeenCalledWith('pages.emptyTrash', { ids: [A, B] });
    expect(t.titles()).toEqual([]);
  });

  it('keeps an armed button while the trash changes elsewhere', async () => {
    vi.useFakeTimers();
    const t = setup([item(A, 'Plans')]);
    await t.view.refresh();
    const remove = t.buttonOf(A, 'Delete forever');
    remove.click();
    t.call.mockImplementationOnce(async () => [
      item(A, 'Plans'),
      item(B, 'Notes'),
    ]);
    await t.view.refresh();
    // Not redrawn under the question.
    expect(t.buttonOf(A, 'Delete forever')).toBe(remove);
    expect(t.titles()).toEqual(['Plans']);
    vi.advanceTimersByTime(3000);
    expect(t.titles()).toEqual(['Plans', 'Notes']);
  });

  it('drops an older answer that lands after a newer one', async () => {
    const t = setup([item(A, 'Plans')]);
    let release: (value: TrashedPage[]) => void = () => undefined;
    t.call.mockImplementationOnce(
      () => new Promise<TrashedPage[]>((resolve) => (release = resolve)),
    );
    const older = t.view.refresh();
    await t.view.refresh();
    expect(t.titles()).toEqual(['Plans']);
    release([]);
    await older;
    expect(t.titles()).toEqual(['Plans']);
  });

  it('shows a page again when restoring it fails', async () => {
    const t = setup([item(A, 'Plans')]);
    await t.view.refresh();
    t.call.mockImplementationOnce(async () => {
      throw new Error('Host away');
    });
    t.buttonOf(A, 'Restore').click();
    await t.settle();
    await t.settle();
    expect(t.onError).toHaveBeenCalled();
    expect(t.titles()).toEqual(['Plans']);
  });
});

describe('daysLeft', () => {
  it('counts down from 30 days', () => {
    expect(daysLeft('2026-12-09T12:00:00.000Z', NOW)).toBe('30 days left');
    expect(daysLeft('2026-11-09T13:00:00.000Z', NOW)).toBe(
      'Deleted for good within a day',
    );
  });
});
