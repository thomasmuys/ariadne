// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type { SignInPrompt } from '../../browser-tabs/site-sign-in.ts';
import { createSignInBar } from './sign-in-bar.ts';

const tab = (id: string, signIn: SignInPrompt | undefined): BrowserTab => ({
  id,
  url: 'https://intranet.example/',
  title: '',
  loading: true,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  certificate: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission: undefined,
  signIn,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
});

const prompt = (id: string, change: Partial<SignInPrompt> = {}) => ({
  id,
  origin: 'https://intranet.example',
  realm: 'Staff only, call 555',
  proxy: false,
  plain: false,
  retry: false,
  opening: true,
  ...change,
});

function setUp() {
  const root = document.createElement('form');
  document.body.append(root);
  const acts: BrowserAction[] = [];
  let answered = 0;
  const bar = createSignInBar({
    root,
    act: (action) => acts.push(action),
    afterAnswer: () => answered++,
    mayFocus: () => document.activeElement === document.body,
  });
  const [user, password] = root.querySelectorAll('input');
  const text = () => root.querySelector('.browser-sign-in-text')!.textContent;
  const note = () => root.querySelector<HTMLElement>('.browser-sign-in-note')!;
  const cancel = [...root.querySelectorAll('button')].find(
    (b) => b.textContent === 'Cancel',
  )!;
  return {
    root,
    bar,
    acts,
    user: user!,
    password: password!,
    text,
    note,
    cancel,
    answered: () => answered,
  };
}

afterEach(() => document.body.replaceChildren());

describe('sign-in bar', () => {
  it('names the site, not its realm, takes the keyboard and signs in', () => {
    const ui = setUp();
    const asking = tab('tab-1', prompt('sign-in-1'));
    ui.bar.render(asking, [asking]);
    expect(ui.root.hidden).toBe(false);
    expect(ui.text()).toBe('intranet.example asks you to sign in.');
    expect(ui.note().hidden).toBe(true);
    expect(document.activeElement).toBe(ui.user);
    expect(ui.password.type).toBe('password');
    ui.user.value = 'ann';
    ui.password.value = 'secret';
    ui.root.requestSubmit();
    expect(ui.acts).toEqual([
      {
        type: 'sign-in',
        id: 'tab-1',
        prompt: 'sign-in-1',
        credentials: { user: 'ann', password: 'secret' },
      },
    ]);
    expect(ui.root.hidden).toBe(true);
    expect(ui.password.value).toBe('');
    expect(ui.answered()).toBe(1);
    // It didn't work: the site asks again, with the user name filled in.
    const again = tab('tab-1', prompt('sign-in-2', { retry: true }));
    ui.bar.render(again, [again]);
    expect(ui.user.value).toBe('ann');
    expect(ui.password.value).toBe('');
    expect(document.activeElement).toBe(ui.password);
    // Another profile is another person: its tab gets no user name.
    const elsewhere = {
      ...tab('tab-2', prompt('sign-in-3', { retry: true })),
      profile: 'work',
    };
    ui.bar.render(elsewhere, [again, elsewhere]);
    expect(ui.user.value).toBe('');
  });

  it('cancels with Cancel or Escape', () => {
    const ui = setUp();
    const asking = tab('tab-1', prompt('sign-in-1'));
    ui.bar.render(asking, [asking]);
    ui.cancel.click();
    const next = tab('tab-1', prompt('sign-in-2'));
    ui.bar.render(next, [next]);
    ui.user.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(ui.acts).toEqual([
      { type: 'sign-in', id: 'tab-1', prompt: 'sign-in-1' },
      { type: 'sign-in', id: 'tab-1', prompt: 'sign-in-2' },
    ]);
  });

  it('warns about plain connections, failed tries and proxies', () => {
    const ui = setUp();
    const plain = tab(
      'tab-1',
      prompt('a', { origin: 'http://router.local', plain: true }),
    );
    ui.bar.render(plain, [plain]);
    expect(ui.text()).toBe('http://router.local asks you to sign in.');
    expect(ui.note().hidden).toBe(false);
    expect(ui.note().textContent).toContain("connection isn't private");
    const retry = tab('tab-1', prompt('b', { retry: true }));
    ui.bar.render(retry, [retry]);
    expect(ui.note().textContent).toBe(
      "That user name or password didn't work. Try again.",
    );
    const proxy = tab(
      'tab-1',
      prompt('c', { origin: 'proxy.corp:3128', proxy: true }),
    );
    ui.bar.render(proxy, [proxy]);
    expect(ui.text()).toBe('The proxy proxy.corp:3128 asks you to sign in.');
  });

  it('keeps what was typed while another tab shows, and never redraws it', () => {
    const ui = setUp();
    const first = tab('tab-1', prompt('sign-in-1'));
    const other = tab('tab-2', undefined);
    ui.bar.render(first, [first, other]);
    ui.user.value = 'ann';
    ui.password.value = 'half';
    // The same request pushed again leaves the fields alone.
    ui.bar.render({ ...first, loading: false }, [first, other]);
    expect(ui.password.value).toBe('half');
    ui.bar.render(other, [first, other]);
    expect(ui.root.hidden).toBe(true);
    expect(ui.user.value).toBe('');
    ui.bar.render(first, [first, other]);
    expect(ui.user.value).toBe('ann');
    expect(ui.password.value).toBe('half');
    // Once the request is gone, so is what was typed for it.
    const done = tab('tab-1', undefined);
    ui.bar.render(other, [done, other]);
    ui.bar.render(first, [first, other]);
    expect(ui.user.value).toBe('');
  });

  it('leaves the keyboard where the user is typing', () => {
    const ui = setUp();
    const address = document.createElement('input');
    document.body.append(address);
    address.focus();
    const asking = tab('tab-1', prompt('sign-in-1'));
    ui.bar.render(asking, [asking]);
    expect(document.activeElement).toBe(address);
  });
});
