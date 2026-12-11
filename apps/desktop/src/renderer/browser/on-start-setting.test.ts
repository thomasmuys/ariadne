// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnStart } from '../../browser-tabs/tab-session.ts';
import type { Picker } from '../picker/picker.ts';
import { mountOnStartSetting } from './on-start-setting.ts';

afterEach(() => {
  document.body.replaceChildren();
});

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('On start setting', () => {
  it('shows what the browser opens at start and sends a new choice', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const sent: OnStart[] = [];
    let push: (choice: OnStart) => void = () => undefined;
    const part = mountOnStartSetting(root, {
      getOnStart: vi.fn(() => Promise.resolve<OnStart>('continue')),
      onOnStart: (listener) => {
        push = listener;
        return () => undefined;
      },
      setOnStart: (choice) => {
        sent.push(choice);
        return Promise.resolve();
      },
    });
    const picker = root.querySelector<Picker>('#browser-on-start')!;
    expect(root.querySelector('label')!.textContent).toBe('On start');
    part.show?.();
    await flush();
    expect(picker.value).toBe('continue');
    expect(root.textContent).toContain('every tab comes back');
    picker.value = 'new-tab';
    picker.dispatchEvent(new Event('change'));
    expect(sent).toEqual(['new-tab']);
    expect(root.textContent).toContain('only your pinned tabs come back');
    await flush();
    expect(picker.value).toBe('new-tab');
    // Chosen again in another window.
    push('continue');
    expect(picker.value).toBe('continue');
  });
});
