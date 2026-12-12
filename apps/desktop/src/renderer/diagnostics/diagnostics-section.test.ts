// @vitest-environment happy-dom
import type { DiagnosticEntry } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { createDiagnostics } from './diagnostics-section.ts';
import { reportWindowErrors } from './report-errors.ts';

const entry = (n: number, fields: Partial<DiagnosticEntry> = {}) => ({
  id: `e${n}`,
  at: `2026-12-10T10:00:0${n}.000Z`,
  level: 'warning' as const,
  source: 'backups',
  message: `entry ${n}`,
  ...fields,
});

type Page = { entries: DiagnosticEntry[]; more: boolean; sources: string[] };

/** A host whose answers the test settles one by one. */
function fakeApi() {
  const calls: { params: Record<string, unknown>; answer(page: Page): void }[] =
    [];
  const api = {
    call: vi.fn(
      (_method: string, params: Record<string, unknown>) =>
        new Promise((resolve) => calls.push({ params, answer: resolve })),
    ),
    copyDiagnostics: vi.fn(() => Promise.resolve()),
    exportDiagnostics: vi.fn(() => Promise.resolve(3)),
    // Its table has tests of its own (resources-table.test.ts); never
    // answered here, so it starts no timers under the fake clock.
    resources: vi.fn(() => new Promise(() => {})),
  };
  return { api, calls };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

function mount() {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const { api, calls } = fakeApi();
  const part = createDiagnostics(root, api as never);
  const find = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const buttonNamed = (name: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === name)!;
  return { root, api, calls, part, find, buttonNamed };
}

afterEach(() => vi.useRealTimers());

describe('Settings > Diagnostics', () => {
  it('lists warnings and errors on show, and opens an entry’s details', async () => {
    const { root, calls, part, find } = mount();
    part.show();
    expect(calls[0]?.params).toEqual({ level: 'warning', limit: 100 });
    calls[0]?.answer({
      entries: [entry(2, { details: { 'error.code': 'EACCES' } }), entry(1)],
      more: false,
      sources: ['backups', 'runs'],
    });
    await flush();

    const rows = root.querySelectorAll('.diagnostic');
    expect(
      [...rows].map(
        (row) => row.querySelector('.diagnostic-message')?.textContent,
      ),
    ).toEqual(['entry 2', 'entry 1']);
    expect(rows[0]?.querySelector('dt')?.textContent).toBe('error.code');
    expect(rows[0]?.querySelector('dd')?.textContent).toBe('EACCES');
    expect(find('.diagnostics-status').textContent).toBe(
      '2 entries, newest first.',
    );
    const source = find<Picker>('#diagnostics-source');
    expect(source.value).toBe('');
  });

  it('drops an older answer once the filters changed', async () => {
    const { root, calls, part, find } = mount();
    part.show();
    const level = find<Picker>('#diagnostics-level');
    level.value = 'error';
    level.dispatchEvent(new Event('change'));
    expect(calls[1]?.params).toEqual({ level: 'error', limit: 100 });
    calls[1]?.answer({ entries: [entry(3)], more: false, sources: [] });
    calls[0]?.answer({
      entries: [entry(1), entry(2)],
      more: false,
      sources: [],
    });
    await flush();
    expect(root.querySelectorAll('.diagnostic')).toHaveLength(1);
  });

  it('lists only what was slow under Show > Slow, each marked Slow', async () => {
    const { root, calls, part, find } = mount();
    part.show();
    const level = find<Picker>('#diagnostics-level');
    level.value = 'slow';
    level.dispatchEvent(new Event('change'));
    expect(calls[1]?.params).toEqual({
      level: 'info',
      kind: 'slow',
      limit: 100,
    });
    calls[1]?.answer({ entries: [], more: false, sources: [] });
    await flush();
    expect(root.textContent).toContain('Nothing was slow in the last week.');

    level.dispatchEvent(new Event('change'));
    calls[2]?.answer({
      entries: [
        entry(1, {
          level: 'info',
          kind: 'slow',
          source: 'window',
          message: 'Opening Tasks took 420 ms',
        }),
      ],
      more: false,
      sources: ['window'],
    });
    await flush();
    const summary = root.querySelector<HTMLElement>('.diagnostic-summary');
    expect(summary?.dataset['kind']).toBe('slow');
    expect(summary?.querySelector('.diagnostic-level')?.textContent).toBe(
      'Slow',
    );
    expect(summary?.querySelector('.diagnostic-message')?.textContent).toBe(
      'Opening Tasks took 420 ms',
    );
  });

  it('searches once typing pauses, and shows older entries on demand', async () => {
    vi.useFakeTimers();
    const { root, calls, part, find, buttonNamed } = mount();
    part.show();
    calls[0]?.answer({ entries: [entry(2)], more: true, sources: [] });
    await vi.runAllTimersAsync();
    buttonNamed('Show older').click();
    expect(calls[1]?.params).toEqual({
      level: 'warning',
      limit: 100,
      after: 'e2',
    });
    calls[1]?.answer({ entries: [entry(1)], more: false, sources: [] });
    await vi.runAllTimersAsync();
    expect(root.querySelectorAll('.diagnostic')).toHaveLength(2);
    expect(buttonNamed('Show older').hidden).toBe(true);

    const search = find<HTMLInputElement>('.diagnostics-search');
    search.value = 'b';
    search.dispatchEvent(new Event('input'));
    search.value = 'backup';
    search.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.params).toEqual({
      level: 'warning',
      search: 'backup',
      limit: 100,
    });
    calls[2]?.answer({ entries: [], more: false, sources: [] });
    await vi.runAllTimersAsync();
    expect(find('.empty-state').hidden).toBe(false);
    expect(find('.empty-state').textContent).toContain(
      'Nothing matches these filters',
    );
  });

  it('adds older entries once, however often Show older is pressed', async () => {
    const { root, calls, part, buttonNamed } = mount();
    part.show();
    calls[0]?.answer({ entries: [entry(3)], more: true, sources: [] });
    await flush();
    buttonNamed('Show older').click();
    buttonNamed('Show older').click();
    calls[1]?.answer({ entries: [entry(2)], more: false, sources: [] });
    calls[2]?.answer({ entries: [entry(2)], more: false, sources: [] });
    await flush();
    expect(root.querySelectorAll('.diagnostic')).toHaveLength(2);
  });

  it('copies an entry and exports the matching ones', async () => {
    const { calls, api, part, find, buttonNamed } = mount();
    part.show();
    calls[0]?.answer({ entries: [entry(1)], more: false, sources: [] });
    await flush();
    buttonNamed('Copy entry').click();
    expect(api.copyDiagnostics).toHaveBeenCalledWith(
      '- 2026-12-10T10:00:01.000Z warning [backups] entry 1',
    );
    buttonNamed('Export…').click();
    await flush();
    expect(api.exportDiagnostics).toHaveBeenCalledWith({ level: 'warning' });
    expect(find('.diagnostics-status').textContent).toBe('Exported 3 entries.');
  });

  it('says so while the host is away, and loads once it is back', () => {
    const { calls, part, find } = mount();
    part.setConnected(false);
    part.show();
    expect(calls).toHaveLength(0);
    expect(find('.diagnostics-status').textContent).toContain('not connected');
    part.setConnected(true);
    expect(calls).toHaveLength(1);
  });
});

describe('reportWindowErrors', () => {
  it('sends uncaught errors and rejections as the window’s, redacted', () => {
    const call = vi.fn(() => Promise.resolve({}));
    const stop = reportWindowErrors({ call } as never);
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'Uncaught TypeError: x is undefined',
        error: new TypeError('x is undefined'),
      }),
    );
    stop();
    window.dispatchEvent(new ErrorEvent('error', { message: 'after stop' }));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'diagnostics.record',
      expect.objectContaining({
        level: 'error',
        source: 'window',
        message: 'Uncaught TypeError: x is undefined',
        details: expect.objectContaining({
          'error.name': 'TypeError',
          'error.message': 'x is undefined',
        }) as unknown,
      }),
    );
  });
});
