import { describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from './browser-state.ts';
import { tabMenu } from './tab-menus.ts';

const tab = (change: Partial<BrowserTab>) =>
  ({ id: 't', pinned: false, byAgent: false, ...change }) as BrowserTab;
const labels = (change: Partial<BrowserTab>) =>
  tabMenu(tab(change), vi.fn()).map((item) => item.label ?? item.type);

describe('tabMenu', () => {
  it('pins or unpins the user’s tabs, never an agent’s, and mutes any', () => {
    expect(labels({})).toEqual([
      'Pin tab',
      'Mute tab',
      'separator',
      'Close tab',
    ]);
    expect(labels({ pinned: true, muted: true })).toEqual([
      'Unpin tab',
      'Unmute tab',
      'separator',
      'Close tab',
    ]);
    expect(labels({ byAgent: true })).toEqual([
      'Mute tab',
      'separator',
      'Close tab',
    ]);
  });

  it('runs the chosen action', () => {
    const run = vi.fn();
    const [pin] = tabMenu(tab({}), run);
    (pin!.click as () => void)();
    expect(run).toHaveBeenCalledWith('pin');
    const [, mute] = tabMenu(tab({ audible: true }), run);
    (mute!.click as () => void)();
    expect(run).toHaveBeenLastCalledWith('mute');
  });
});
