// @vitest-environment happy-dom
import type { HostEvent, OutsideUsageStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsContext } from '../settings/settings-section.ts';
import { mountOutsideSetting, outsideStatusText } from './outside-setting.ts';

const now = new Date('2026-12-11T15:00:00');
const status = (
  extra: Partial<OutsideUsageStatus> = {},
): OutsideUsageStatus => ({
  on: true,
  files: 42,
  skipped: 0,
  readAt: new Date('2026-12-11T14:59:00').toISOString(),
  problem: null,
  ...extra,
});

describe('use outside Ariadne in words', () => {
  it('says what was read and when, and what was skipped', () => {
    expect(outsideStatusText(status(), now)).toMatch(
      /^Read 42 log files from Claude Code and Codex, Today .+\.$/,
    );
    expect(outsideStatusText(status({ skipped: 1, files: 1 }), now)).toMatch(
      /^Read 1 log file from .+\. 1 line could not be read and was skipped\.$/,
    );
    expect(outsideStatusText(status({ readAt: null, files: 0 }), now)).toBe(
      'Reading Claude Code and Codex logs on this computer (0 log files so far).',
    );
    expect(outsideStatusText(status({ on: false }), now)).toMatch(/^Off: /);
  });
});

describe('Settings › Usage › Use outside Ariadne', () => {
  afterEach(() => document.body.replaceChildren());

  it('shows the choice, changes it and follows the host', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    let listener: (event: HostEvent) => void = () => {};
    const call = vi.fn((method: string, params?: { on: boolean }) =>
      Promise.resolve(
        method === 'usage.setOutside'
          ? status({ on: params?.on ?? true })
          : status({ problem: 'Could not read /x.' }),
      ),
    );
    const errors: unknown[] = [];
    const part = mountOutsideSetting(root, {
      api: {
        call,
        onHostEvent: (on: (event: HostEvent) => void) => {
          listener = on;
          return () => {};
        },
      } as unknown as SettingsContext['api'],
      onError: (error) => errors.push(error),
      connected: () => true,
    });
    part.show?.();
    await new Promise((resolve) => setTimeout(resolve));
    const box = root.querySelector<HTMLInputElement>('#usage-outside')!;
    expect(box.checked).toBe(true);
    expect(root.querySelector('.usage-price-problem')?.textContent).toBe(
      'Could not read /x.',
    );
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(call).toHaveBeenLastCalledWith('usage.setOutside', { on: false });
    await new Promise((resolve) => setTimeout(resolve));
    expect(box.checked).toBe(false);
    expect(root.querySelector('.settings-status')?.textContent).toMatch(/^Off/);
    listener({
      type: 'event',
      event: 'usage.outsideChanged',
      data: status({ files: 7 }),
    });
    expect(box.checked).toBe(true);
    expect(root.querySelector('.settings-status')?.textContent).toMatch(
      /^Read 7 log files/,
    );
    expect(errors).toEqual([]);
  });
});
