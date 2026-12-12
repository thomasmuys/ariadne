// @vitest-environment happy-dom
import type { HostEvent, WorkingCopy } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import { agentsSection } from './queue-limit.ts';
import { flush, makeRun, OTHER, RUN, setup } from './runs-test-setup.ts';

const local: WorkingCopy = {
  id: RUN,
  title: 'Make the jump higher',
  branch: 'ariadne/jump',
  project: 'Game',
  createdAt: '2026-01-01T10:00:00.000Z',
  bytes: 2048,
  path: '/copies/jump',
  busy: false,
  state: 'local',
  problem: null,
};
const pushed: WorkingCopy = {
  ...local,
  id: OTHER,
  title: 'Fix sound',
  branch: 'ariadne/sound',
  state: 'pushed',
};

function mount(list: () => Promise<unknown>) {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  let emit: (event: HostEvent) => void = () => {};
  const call = vi.fn(async (method: string, params: unknown) => {
    if (method === 'runs.queueLimit') return { limit: 2 };
    if (method === 'runs.workingCopies') return list();
    return params;
  });
  const part = agentsSection.mount(root, {
    api: {
      call,
      onHostEvent(listener: typeof emit) {
        emit = listener;
        return () => {};
      },
    } as never,
    commands: createCommandRegistry(() => {}),
    onError: vi.fn(),
    connected: () => true,
    attention: vi.fn(),
    title: root,
    open: vi.fn(),
    openView: vi.fn(),
  })!;
  part.show?.();
  const press = (name: string) =>
    Array.from(root.querySelectorAll('button'))
      .find((b) => b.textContent === name)!
      .click();
  const input = (selector: string) =>
    root.querySelector<HTMLInputElement>(selector)!;
  return { root, part, call, press, input, emit };
}

describe('working copies in Agents', () => {
  it('warns before removing a selection and confirms local work only on its own run', async () => {
    const t = mount(async () => ({
      copies: [local, pushed],
      more: false,
      days: 0,
    }));
    await flush();
    expect(t.root.textContent).toContain('Make the jump higher · Game');
    expect(t.root.textContent).toContain('Only local · 2 KB');
    expect(t.root.textContent).toContain('Pushed');
    const boxes = t.root.querySelectorAll<HTMLInputElement>('.copy-row input');
    boxes.forEach((box) => box.click());
    t.press('Remove selected (2)');
    expect(t.root.querySelector('.copy-warning')?.textContent).toContain(
      'Unpushed work in ariadne/jump.',
    );
    t.press('Cancel');
    expect(t.call).not.toHaveBeenCalledWith(
      'runs.removeCopy',
      expect.anything(),
    );
    t.press('Remove selected (2)');
    t.press('Confirm removal');
    await flush();
    expect(t.call).toHaveBeenCalledWith('runs.removeCopy', {
      id: RUN,
      confirmLocal: true,
    });
    expect(t.call).toHaveBeenCalledWith('runs.removeCopy', {
      id: OTHER,
      confirmLocal: false,
    });
    expect(document.activeElement?.textContent).toBe('Refresh');
  });

  it('keeps focus, selection and typed days while other windows change a run or the policy', async () => {
    const t = mount(async () => ({
      copies: [local, { ...pushed, busy: true }],
      more: false,
      days: 7,
    }));
    await flush();
    expect(t.input('.copy-row:last-child input').disabled).toBe(true);
    const box = t.input('.copy-row input');
    box.click();
    const days = t.input('#copy-days');
    days.value = '21';
    days.dispatchEvent(new Event('input'));
    box.focus();
    t.emit({ type: 'event', event: 'projects.changed', data: {} });
    t.emit({
      type: 'event',
      event: 'runs.copyDaysChanged',
      data: { days: 30 },
    });
    await flush();
    expect(document.activeElement).toBe(box);
    expect(box.checked).toBe(true);
    expect(days.value).toBe('21');
    t.press('Save');
    await flush();
    expect(t.call).toHaveBeenCalledWith('runs.setCopyDays', { days: 21 });
    t.part.setConnected?.(false);
    expect(t.root.textContent).toContain('Reconnect');
    expect(days.disabled).toBe(true);
  });

  it('drops old and closed loads and lets a failed check be retried', async () => {
    const old = Promise.withResolvers<unknown>();
    const late = Promise.withResolvers<unknown>();
    const list = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ copies: [], more: false, days: 0 })
      .mockReturnValueOnce(late.promise);
    const t = mount(list);
    t.press('Refresh');
    await flush();
    expect(t.root.textContent).toContain('Could not check');
    t.press('Refresh');
    old.resolve({ copies: [local], more: false, days: 3 });
    await flush();
    expect(t.root.textContent).toContain('No working copies');
    t.press('Refresh');
    t.part.hide?.();
    late.resolve({ copies: [pushed], more: false, days: 5 });
    await flush();
    expect(t.root.querySelector('.copy-row')).toBeNull();
  });

  it('shows the path in a review and lets Escape cancel before a separate confirmation', async () => {
    const t = setup({
      run: makeRun({ status: 'done', branch: local.branch, review: 'pending' }),
    });
    await t.view.show();
    await flush();
    const remove = t.q('.review-copy > button');
    expect(t.q('.review-copy').textContent).toContain('/copies/jump');
    remove.click();
    expect(t.q('.copy-warning').textContent).toContain(
      'Uncommitted changes will be lost',
    );
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(document.activeElement).toBe(remove);
    expect(t.calls.some((c) => c.method === 'runs.removeCopy')).toBe(false);
    remove.click();
    t.q('.review-copy .danger').click();
    await flush();
    expect(t.calls).toContainEqual({
      method: 'runs.removeCopy',
      params: { id: RUN, confirmLocal: true },
    });
  });
});
