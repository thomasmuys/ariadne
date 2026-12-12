// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../update-state.ts';
import { createUpdatePanel } from './update-panel.ts';

function setup(initial: UpdateState | undefined) {
  document.body.innerHTML = '<div id="update" hidden></div>';
  const root = document.querySelector<HTMLElement>('#update')!;
  let push: (state: UpdateState) => void = () => undefined;
  const api = {
    getUpdateState: vi.fn(async () => initial),
    onUpdateState: vi.fn((listener: (state: UpdateState) => void) => {
      push = listener;
      return () => undefined;
    }),
    checkForUpdates: vi.fn(async () => undefined),
    updateNow: vi.fn(async () => undefined),
  };
  const onAttention = vi.fn<(reason: string | undefined) => void>();
  createUpdatePanel(root, api, onAttention);
  return { root, api, onAttention, push: (state: UpdateState) => push(state) };
}

const MB = 1024 * 1024;
const tick = () => new Promise((resolve) => setTimeout(resolve));
const buttonNamed = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === name)!;

describe('update panel', () => {
  it('stays hidden in builds that cannot update', async () => {
    const { root } = setup(undefined);
    await tick();
    expect(root.hidden).toBe(true);
  });

  it('offers the new build and updates on one click', async () => {
    const { root, api, push } = setup({
      current: '0.1.89',
      status: 'idle',
      checked: false,
    });
    await tick();
    expect(root.textContent).toContain('Ariadne build 89');
    push({ current: '0.1.89', status: 'available', version: '0.1.92' });
    expect(root.textContent).toContain('Build 92 is available.');
    buttonNamed(root, 'Update now').click();
    expect(api.updateNow).toHaveBeenCalledOnce();
    push({
      current: '0.1.89',
      status: 'downloading',
      version: '0.1.92',
      percent: 40,
    });
    expect(root.querySelector('progress')!.value).toBe(40);
    expect(root.textContent).toContain('40%');
    // No pace until it is measured.
    expect(root.querySelector('.update-pace')).toBeNull();
    push({
      current: '0.1.89',
      status: 'downloading',
      version: '0.1.92',
      percent: 41,
      bytesPerSecond: 2.4 * 1024 * 1024,
      secondsLeft: 28,
    });
    expect(root.querySelector('.update-pace')!.textContent).toBe(
      '2.4 MB/s, about 30 s left',
    );
    // Only the changed parts download.
    push({
      current: '0.1.89',
      status: 'downloading',
      version: '0.1.92',
      percent: 42,
      bytes: 4.1 * 1024 * 1024,
    });
    expect(root.textContent).toContain('Downloading build 92… 42% of 4.1 MB');
    push({ current: '0.1.89', status: 'installing', version: '0.1.92' });
    expect(root.querySelector('.update-pace')).toBeNull();
  });

  it('says when agent work is still finishing on the older build', async () => {
    const { root, push } = setup({
      current: '0.1.92',
      status: 'idle',
      checked: false,
    });
    await tick();
    expect(root.querySelector('.update-finishing')).toBeNull();
    push({
      current: '0.1.92',
      finishingOn: '0.1.89',
      status: 'idle',
      checked: false,
    });
    expect(root.querySelector('.update-finishing')!.textContent).toBe(
      'Agent work is finishing on build 89. The background service moves to build 92 once it is done.',
    );
  });

  it('says when an update did not start and the app went back', async () => {
    const { root, push } = setup(undefined);
    push({
      current: '0.1.89',
      rolledBack: {
        version: '0.1.92',
        reason: 'it closed before it was ready',
      },
      status: 'available',
      version: '0.1.92',
    });
    const note = root.querySelector('.update-rolled-back')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe(
      'Build 92 did not start (it closed before it was ready), so Ariadne went back to build 89.',
    );
  });

  it('never asks for a token when a check fails', async () => {
    const { root, onAttention, push } = setup(undefined);
    push({
      current: '0.1.89',
      status: 'error',
      message:
        'Could not check for updates. Check your connection and try again.',
    });
    expect(root.querySelector('input, form')).toBeNull();
    expect(root.textContent).not.toMatch(/token/i);
    expect(buttonNamed(root, 'Try again')).toBeDefined();
    expect(onAttention).toHaveBeenLastCalledWith(
      'Checking for updates failed.',
    );
  });

  it('does not swap the button the user is pressing', async () => {
    const { root, push } = setup({
      current: '0.1.89',
      status: 'available',
      version: '0.1.126',
    });
    await tick();
    const pressed = buttonNamed(root, 'Update now');
    pressed.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    push({ current: '0.1.89', status: 'available', version: '0.1.128' });
    expect(root.contains(pressed)).toBe(true);
    expect(root.textContent).toContain('Build 126');
    document.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await tick();
    expect(root.textContent).toContain('Build 128 is available.');
  });

  it('keeps keyboard focus on the line when a newer build shows up', async () => {
    const { root, push } = setup({
      current: '0.1.89',
      status: 'ready',
      version: '0.1.126',
    });
    await tick();
    buttonNamed(root, 'Restart to update').focus();
    push({ current: '0.1.89', status: 'available', version: '0.1.128' });
    expect(document.activeElement).toBe(buttonNamed(root, 'Update now'));
  });

  it('flags Settings while an update waits for the user', async () => {
    const { onAttention, push } = setup({
      current: '0.1.89',
      status: 'idle',
      checked: false,
    });
    await tick();
    expect(onAttention).toHaveBeenLastCalledWith(undefined);
    push({ current: '0.1.89', status: 'ready', version: '0.1.92' });
    expect(onAttention).toHaveBeenLastCalledWith(
      'An update is ready to install.',
    );
  });

  it("shows the update's size and that it fits before Update now", async () => {
    const { root } = setup({
      current: '0.1.89',
      status: 'available',
      version: '0.1.92',
      size: 85 * MB,
      installSize: 310 * MB,
      space: 'ok',
      drive: 'C:',
    });
    await tick();
    expect(root.querySelector('.update-fit')!.textContent).toBe(
      '85 MB download, about 310 MB installed. Enough free space on C:.',
    );
    expect(buttonNamed(root, 'Update now')).toBeDefined();
  });

  it('offers Check again instead of an update that does not fit', async () => {
    const { root, api } = setup({
      current: '0.1.89',
      status: 'available',
      version: '0.1.92',
      size: 85 * MB,
      space: 'short',
      drive: 'C:',
      needed: 420 * MB,
      free: 180 * MB,
    });
    await tick();
    const note = root.querySelector<HTMLElement>('.update-fit')!;
    expect(note.dataset.space).toBe('short');
    expect(
      buttonNamed(root, 'Check again').getAttribute('aria-describedby'),
    ).toBe(note.id);
    expect(note.textContent).toContain('needs 420 MB, 180 MB free on C:');
    expect(buttonNamed(root, 'Update now')).toBeUndefined();
    buttonNamed(root, 'Check again').click();
    expect(api.checkForUpdates).toHaveBeenCalledOnce();
    expect(api.updateNow).not.toHaveBeenCalled();
  });
});
