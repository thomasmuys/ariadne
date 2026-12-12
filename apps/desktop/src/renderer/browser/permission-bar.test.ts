// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type { PermissionPrompt } from '../../browser-tabs/site-permissions.ts';
import { createPermissionBar } from './permission-bar.ts';

const tab = (permission: PermissionPrompt | undefined): BrowserTab => ({
  id: 'tab-1',
  url: 'https://meet.example/room',
  title: 'Room',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  certificate: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission,
  signIn: undefined,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
});

const SHARE: PermissionPrompt = {
  id: 'ask-1',
  origin: 'https://meet.example',
  kinds: [],
  share: [
    {
      id: 'window:7:0',
      name: 'Slides',
      kind: 'window',
      thumbnail: btoa('jpg'),
    },
    { id: 'screen:0:0', name: 'Entire screen', kind: 'screen', thumbnail: '' },
  ],
};

function setUp() {
  const root = document.createElement('div');
  document.body.append(root);
  const acts: BrowserAction[] = [];
  const bar = createPermissionBar({
    root,
    act: (action) => acts.push(action),
    afterAnswer: () => undefined,
  });
  const named = (name: string) =>
    [...root.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
    )!;
  const visible = () =>
    [...root.querySelectorAll('button')]
      .filter((b) => !b.hidden)
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
  return { root, bar, acts, named, visible };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('permission bar', () => {
  it('lists screens, then windows, and shares the one picked', () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:1');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    const t = setUp();
    t.bar.render(tab(SHARE));
    expect(t.root.hidden).toBe(false);
    expect(t.root.textContent).toContain(
      'meet.example wants to see a screen or window. Pick one to share.',
    );
    expect(t.visible()).toEqual(['Share', 'Not now']);
    const choices = [...t.root.querySelectorAll('label')];
    expect(choices.map((c) => c.textContent)).toEqual([
      'Entire screen',
      'Slides',
    ]);
    // Only the window has a picture.
    expect(t.root.querySelectorAll('img')).toHaveLength(1);
    expect(created).toHaveBeenCalledOnce();
    // Nothing is picked at first, so Share waits for a pick.
    expect(t.named('Share').disabled).toBe(true);
    const slides = choices[1]!.querySelector('input')!;
    slides.checked = true;
    slides.dispatchEvent(new Event('change'));
    expect(t.named('Share').disabled).toBe(false);
    t.named('Share').click();
    expect(t.acts).toEqual([
      {
        type: 'permission',
        id: 'tab-1',
        prompt: 'ask-1',
        answer: 'allow',
        source: 'window:7:0',
      },
    ]);
    expect(t.root.hidden).toBe(true);
    expect(t.root.querySelector('label')).toBeNull();
    expect(revoked).toHaveBeenCalledWith('blob:1');
  });

  it('goes back to Allow and Block for the next question', () => {
    const t = setUp();
    t.bar.render(tab(SHARE));
    t.named('Not now').click();
    expect(t.acts).toEqual([
      { type: 'permission', id: 'tab-1', prompt: 'ask-1', answer: 'dismiss' },
    ]);
    t.bar.render(
      tab({ id: 'ask-2', origin: 'https://meet.example', kinds: ['camera'] }),
    );
    expect(t.visible()).toEqual(['Allow', 'Block', 'Not now']);
    expect(t.root.querySelector('[role="radiogroup"]')).toBeNull();
  });
});
