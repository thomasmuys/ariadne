import { expect, it, vi } from 'vitest';
import {
  desktopSmokePage,
  runSmokeScenario,
  smokeWait,
} from '../tooling/smoke-scenario.ts';
import { DesktopInspector } from '../tooling/desktop-inspector.ts';

it('retries an uncommitted renderer observation, but propagates transport failure', async () => {
  const read = vi
    .fn<(expression: string) => Promise<unknown>>()
    .mockResolvedValueOnce('loading')
    .mockResolvedValueOnce('Workspace');
  const page = { read, press: vi.fn<() => Promise<void>>() };
  await smokeWait(page, 'heading', 'Workspace');
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValueOnce(new Error('Renderer exited'));
  await expect(smokeWait(page, 'heading', 'Workspace')).rejects.toThrow(
    'Renderer exited',
  );
});

it('fails when Tab cannot reach the sample and never marks navigation complete', async () => {
  const page = {
    read: vi.fn((expression: string): Promise<unknown> =>
      Promise.resolve(
        expression.includes("querySelector('h1')")
          ? 'Workspace'
          : expression.includes('tagName')
            ? 'H1'
            : false,
      ),
    ),
    press: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
  const completed: string[] = [];
  const capture = vi.fn<() => Promise<void>>();
  await expect(runSmokeScenario(page, capture, completed)).rejects.toThrow(
    'Keyboard Tab did not reach',
  );
  expect(page.press).toHaveBeenCalledTimes(20);
  expect(completed).toEqual(['workspace']);
  expect(capture).not.toHaveBeenCalled();
});

it('desktop keyboard adapter uses the native renderer input path with modifiers', async () => {
  const evaluate = vi
    .spyOn(DesktopInspector.prototype, 'evaluate')
    .mockResolvedValue(undefined);
  const renderer = vi
    .spyOn(DesktopInspector.prototype, 'renderer')
    .mockResolvedValue('Workspace');
  try {
    // No constructor/process startup is needed to exercise this input adapter.
    const desktop = Object.create(
      DesktopInspector.prototype,
    ) as DesktopInspector;
    const page = desktopSmokePage(desktop);
    await page.press('Enter');
    await page.press('Shift+Tab');
    await page.press('Escape');
    expect(evaluate.mock.calls[0]?.[0]).toContain('"type":"char"');
    expect(evaluate.mock.calls[0]?.[0]).toContain('"keyCode":"Return"');
    expect(evaluate.mock.calls[1]?.[0]).toContain('"modifiers":["shift"]');
    expect(evaluate.mock.calls[2]?.[0]).not.toContain('"type":"char"');
    expect(await page.read('heading')).toBe('Workspace');
    expect(renderer).toHaveBeenCalledWith('heading');
  } finally {
    vi.restoreAllMocks();
  }
});
