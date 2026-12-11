// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import type {
  SitePermissionAction,
  SitePermissionsState,
} from '../../browser-tabs/site-permissions.ts';
import {
  mountSitePermissionsSetting,
  siteRowName,
} from './site-permissions-setting.ts';

const PROFILES: BrowserProfiles = {
  version: 1,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-1', name: 'Work' },
  ],
  agentProfile: 'agent',
  siteRules: [],
};

const STATE: SitePermissionsState = {
  version: 1,
  sites: [
    {
      profile: 'p-1',
      origin: 'https://meet.example',
      answers: { camera: 'allow', microphone: 'allow' },
    },
    {
      profile: 'personal',
      origin: 'https://maps.example',
      answers: { location: 'block' },
    },
  ],
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => document.body.replaceChildren());

describe('siteRowName', () => {
  it('names the profile only when there are several', () => {
    const site = { origin: 'https://meet.example', profile: 'p-1' };
    expect(siteRowName(site, PROFILES)).toBe('meet.example · Work');
    expect(
      siteRowName(site, { ...PROFILES, profiles: [PROFILES.profiles[0]!] }),
    ).toBe('meet.example');
  });
});

describe('site permissions setting', () => {
  it('lists every site with its answers and resets one', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    let push: (state: SitePermissionsState) => void = () => undefined;
    const actions: SitePermissionAction[] = [];
    const part = mountSitePermissionsSetting(root, {
      getSitePermissions: () => Promise.resolve(STATE),
      onSitePermissions: (listener) => {
        push = listener;
        return () => undefined;
      },
      sitePermissionAction: (action) => {
        actions.push(action);
        return Promise.resolve();
      },
      getBrowserProfiles: () => Promise.resolve(PROFILES),
      onBrowserProfiles: () => () => undefined,
    });
    part.show?.();
    await flush();
    const rows = () =>
      [...root.querySelectorAll('li')].map((li) => li.textContent);
    expect(rows()).toEqual([
      'meet.example · WorkCamera allowed, Microphone allowedReset',
      'maps.example · PersonalLocation blockedReset',
    ]);
    root
      .querySelector<HTMLButtonElement>(
        '[aria-label="Reset maps.example · Personal"]',
      )!
      .click();
    expect(actions).toEqual([
      { type: 'reset', profile: 'personal', origin: 'https://maps.example' },
    ]);
    // The keyboard waits on the heading, so the row can go.
    expect(document.activeElement?.textContent).toBe('Site permissions');
    push({ version: 2, sites: [] });
    expect(rows()).toEqual([]);
    expect(root.textContent).toContain('No site has asked yet.');
  });
});
