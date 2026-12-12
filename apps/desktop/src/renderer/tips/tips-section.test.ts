// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import { TIPS } from './registry.ts';
import { createTipStore } from './tip-store.ts';
import { tipsSection } from './tips-section.ts';

// The section starts the app's tip coach, which lives as long as the window
// and has no stop. Started here, it would answer other files' actions in a
// shared worker and fire after their page is gone.
vi.mock('./tip-coach.ts', () => ({ startTipCoach: () => () => {} }));

describe('Settings > Tips', () => {
  it('lists every tip with where it stands, and saves how often they show', () => {
    localStorage.clear();
    const store = createTipStore();
    store.update((state) => ({
      ...state,
      learned: ['slash-menu'],
      seen: ['search-key'],
      lastShown: 1,
    }));
    const root = document.createElement('div');
    document.body.append(root);
    const part =
      tipsSection.mount(root, {
        commands: { run: vi.fn() },
      } as unknown as SettingsContext) ?? {};
    part.show?.();

    let rows = [...root.querySelectorAll('.tip-row')];
    expect(rows).toHaveLength(TIPS.length);
    const statusOf = (id: string) =>
      rows[TIPS.findIndex((tip) => tip.id === id)]?.querySelector('.tip-status')
        ?.textContent;
    expect(statusOf('search-key')).toBe('Shown');
    expect(statusOf('slash-menu')).toBe('You use this');
    expect(statusOf('today-key')).toBe('Not shown yet');
    expect(rows[0]?.textContent).toContain('Ctrl+K');

    const picker = root.querySelector<Picker>('#tips-frequency')!;
    expect(picker.value).toBe('normal');
    picker.value = 'off';
    picker.dispatchEvent(new Event('change'));
    expect(store.read().frequency).toBe('off');

    const again = root.querySelector<HTMLButtonElement>('#tips-again')!;
    expect(again.disabled).toBe(false);
    again.click();
    expect(store.read().seen).toEqual([]);
    expect(store.read().lastShown).toBeUndefined();
    // Learned tips stay learned: the user already does what they say.
    expect(store.read().learned).toEqual(['slash-menu']);
    rows = [...root.querySelectorAll('.tip-row')];
    expect(statusOf('search-key')).toBe('Not shown yet');
    expect(again.disabled).toBe(true);
  });
});
