// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../update-state.ts';
import { createUpdatePanel, NEW_TOKEN_URL } from './update-panel.ts';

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
    setUpdateToken: vi.fn<(token: string) => Promise<void>>(
      async () => undefined,
    ),
    openExternal: vi.fn<(url: string) => Promise<void>>(async () => undefined),
  };
  const onAttention = vi.fn<(reason: string | undefined) => void>();
  createUpdatePanel(root, api, onAttention);
  return { root, api, onAttention, push: (state: UpdateState) => push(state) };
}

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

  it('takes a token and shows why one was refused', async () => {
    const { root, api, push } = setup(undefined);
    push({ current: '0.1.89', status: 'needs-token', refused: false });
    buttonNamed(root, 'Create one on GitHub').click();
    expect(api.openExternal).toHaveBeenCalledWith(NEW_TOKEN_URL);
    api.setUpdateToken.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'ariadne:update-token': Error: That does not look like a GitHub token.",
      ),
    );
    const input = root.querySelector('input')!;
    input.value = ' nope ';
    root.querySelector('form')!.requestSubmit();
    expect(api.setUpdateToken).toHaveBeenCalledWith('nope');
    await tick();
    await tick();
    expect(root.querySelector('[role=alert]')!.textContent).toBe(
      'That does not look like a GitHub token.',
    );
  });

  it('does not redraw while the token is being typed', async () => {
    const { root, push } = setup(undefined);
    push({ current: '0.1.89', status: 'needs-token', refused: false });
    const input = root.querySelector('input')!;
    input.focus();
    input.value = 'github_pat_half';
    push({ current: '0.1.89', status: 'needs-token', refused: false });
    expect(root.querySelector('input')).toBe(input);
    input.blur();
    await tick();
    expect(root.querySelector('input')).not.toBe(input);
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
});
