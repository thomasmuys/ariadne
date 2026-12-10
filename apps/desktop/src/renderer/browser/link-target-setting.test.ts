// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LinkTarget } from '../../browser-tabs/link-target.ts';
import type { Picker } from '../picker/picker.ts';
import { mountLinkTargetSetting } from './link-target-setting.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function setUp(
  answer: (target: LinkTarget) => Promise<void>,
  stored: LinkTarget = 'ariadne',
) {
  const root = document.createElement('div');
  document.body.append(root);
  let push: (target: LinkTarget) => void = () => undefined;
  const sent: LinkTarget[] = [];
  const part = mountLinkTargetSetting(root, {
    getLinkTarget: vi.fn(() => Promise.resolve(stored)),
    onLinkTarget: (listener) => {
      push = listener;
      return () => undefined;
    },
    setLinkTarget: (target) => {
      sent.push(target);
      return answer(target);
    },
  });
  const picker = root.querySelector<Picker>('#browser-link-target')!;
  const pick = (value: string) => {
    picker.value = value;
    picker.dispatchEvent(new Event('change'));
  };
  const alert = root.querySelector<HTMLElement>('[role="alert"]')!;
  return {
    root,
    part,
    sent,
    picker,
    pick,
    alert,
    push: (target: LinkTarget) => push(target),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('link target setting', () => {
  it('shows where links open and sends a new choice', async () => {
    const t = setUp(() => Promise.resolve());
    expect(t.picker.disabled).toBe(true);
    t.part?.show?.();
    await flush();
    expect(t.picker.disabled).toBe(false);
    expect(t.picker.value).toBe('ariadne');
    expect(t.root.textContent).toContain('new tab of Ariadne’s browser');
    t.pick('system');
    expect(t.sent).toEqual(['system']);
    expect(t.root.textContent).toContain('your computer’s default browser');
    await flush();
    expect(t.picker.value).toBe('system');
  });

  it('keeps a choice on its way over news from another window', async () => {
    let answer: () => void = () => undefined;
    const t = setUp(
      () => new Promise<void>((resolve) => (answer = () => resolve())),
    );
    t.push('ariadne');
    t.pick('system');
    t.push('ariadne');
    expect(t.picker.value).toBe('system');
    t.push('system');
    answer();
    await flush();
    expect(t.picker.value).toBe('system');
  });

  it('follows a choice made in another window', () => {
    const t = setUp(() => Promise.resolve());
    t.push('system');
    expect(t.picker.value).toBe('system');
    t.push('ariadne');
    expect(t.picker.value).toBe('ariadne');
  });

  it('does not let a slow first answer undo newer news', async () => {
    const t = setUp(() => Promise.resolve(), 'ariadne');
    t.part?.show?.();
    t.push('system');
    await flush();
    expect(t.picker.value).toBe('system');
  });

  it('goes back and says why when the choice is refused', async () => {
    const t = setUp(() => Promise.reject(new Error('Could not save.')));
    t.push('ariadne');
    t.pick('system');
    await flush();
    expect(t.picker.value).toBe('ariadne');
    expect(t.alert.hidden).toBe(false);
    expect(t.alert.textContent).toBe('Could not save.');
  });

  it('ignores a refusal once a later choice is on its way', async () => {
    const answers: ((ok: boolean) => void)[] = [];
    const t = setUp(
      () =>
        new Promise<void>((resolve, reject) =>
          answers.push((ok) =>
            ok ? resolve() : reject(new Error('Could not save.')),
          ),
        ),
    );
    t.push('ariadne');
    t.pick('system');
    t.pick('ariadne');
    answers[0]!(false);
    await flush();
    expect(t.alert.hidden).toBe(true);
    expect(t.picker.value).toBe('ariadne');
  });
});
