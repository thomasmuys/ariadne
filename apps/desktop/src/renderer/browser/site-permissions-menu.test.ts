// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import type {
  SitePermissionAction,
  SitePermissionsState,
} from '../../browser-tabs/site-permissions.ts';
import { createSitePermissionsMenu } from './site-permissions-menu.ts';

const tab = (url: string): BrowserTab => ({
  id: 'tab-1',
  url,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  certificate: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission: undefined,
  signIn: undefined,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
});

const ANSWERED: SitePermissionsState = {
  version: 1,
  sites: [
    {
      profile: 'personal',
      origin: 'https://meet.example',
      answers: { camera: 'allow', location: 'block' },
    },
    {
      profile: 'work',
      origin: 'https://meet.example',
      answers: { microphone: 'block' },
    },
  ],
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => document.body.replaceChildren());

function setUp(active: BrowserTab | undefined) {
  const toggle = document.createElement('button');
  const panel = document.createElement('div');
  panel.id = 'site-menu';
  document.body.append(toggle, panel);
  let push: (state: SitePermissionsState) => void = () => undefined;
  const actions: SitePermissionAction[] = [];
  let shown = active;
  const menu = createSitePermissionsMenu({
    toggle,
    panel,
    api: {
      getSitePermissions: () => Promise.resolve(ANSWERED),
      onSitePermissions: (listener) => {
        push = listener;
        return () => undefined;
      },
      sitePermissionAction: (action) => {
        actions.push(action);
        return Promise.resolve();
      },
      getAdBlock: () => Promise.reject(new Error('Not in this test')),
      onAdBlock: () => () => undefined,
      adBlockAction: () => Promise.resolve(),
    },
    active: () => shown,
    reload: vi.fn(),
    onError: vi.fn(),
  });
  menu.render(shown);
  const reset = [...panel.querySelectorAll('button')].find(
    (b) => b.textContent === 'Reset permissions',
  )!;
  return {
    toggle,
    panel,
    menu,
    reset,
    actions,
    push: (state: SitePermissionsState) => push(state),
    show: (next: BrowserTab | undefined) => {
      shown = next;
      menu.render(next);
    },
  };
}

describe('site permissions menu', () => {
  it('lists what the tab’s site may use in its profile and resets it', async () => {
    const t = setUp(tab('https://meet.example/room'));
    expect(t.toggle.disabled).toBe(false);
    t.toggle.click();
    await flush();
    expect(t.panel.textContent).toContain('meet.example');
    const rows = [...t.panel.querySelectorAll('li')].map(
      (li) => li.textContent,
    );
    expect(rows).toEqual(['CameraAllowed', 'LocationBlocked']);
    t.reset.click();
    expect(t.actions).toEqual([
      { type: 'reset', profile: 'personal', origin: 'https://meet.example' },
    ]);
    t.push({ version: 2, sites: [ANSWERED.sites[1]!] });
    await flush();
    expect(t.panel.querySelectorAll('li')).toHaveLength(0);
    expect(t.panel.textContent).toContain(
      'meet.example will ask again next time.',
    );
    // Nothing left to reset: pressing again sends nothing.
    expect(t.reset.getAttribute('aria-disabled')).toBe('true');
    t.reset.click();
    expect(t.actions).toHaveLength(1);
  });

  it('is off without a web page and closes when the tab leaves it', async () => {
    const t = setUp(tab(''));
    expect(t.toggle.disabled).toBe(true);
    t.show(tab('https://other.example/'));
    t.toggle.click();
    await flush();
    expect(t.panel.hidden).toBe(false);
    expect(t.panel.textContent).toContain('hasn’t asked to use anything yet');
    t.show(undefined);
    expect(t.panel.hidden).toBe(true);
    expect(t.toggle.disabled).toBe(true);
  });
});
