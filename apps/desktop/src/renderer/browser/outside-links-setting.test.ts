// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_PROFILE_ID,
  type BrowserProfiles,
  type ProfileAction,
} from '../../browser-tabs/profiles.ts';
import type { SiteRule } from '../../browser-tabs/site-rules.ts';
import type { Picker } from '../picker/picker.ts';
import { mountOutsideLinksSetting } from './outside-links-setting.ts';

const state = (version: number, siteRules: SiteRule[]): BrowserProfiles => ({
  version,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-1', name: 'Work' },
  ],
  agentProfile: AGENT_PROFILE_ID,
  siteRules,
});

afterEach(() => {
  document.body.replaceChildren();
});

const flush = () => new Promise((resolve) => setTimeout(resolve));

function setUp(answer: (action: ProfileAction) => Promise<void>) {
  const root = document.createElement('div');
  document.body.append(root);
  let push: (next: BrowserProfiles) => void = () => undefined;
  const sent: ProfileAction[] = [];
  const part = mountOutsideLinksSetting(root, {
    getBrowserProfiles: vi.fn(() =>
      Promise.resolve(state(1, [{ site: '*.contoso.com', profile: 'p-1' }])),
    ),
    onBrowserProfiles: (listener) => {
      push = listener;
      return () => undefined;
    },
    browserProfileAction: (action) => {
      sent.push(action);
      return answer(action);
    },
  });
  const site = root.querySelector<HTMLInputElement>('#browser-rule-site')!;
  const picker = root.querySelector<Picker>('#browser-rule-profile')!;
  const form = root.querySelector('form')!;
  const alert = root.querySelector<HTMLElement>('[role="alert"]')!;
  const rows = () =>
    [...root.querySelectorAll('li')].map((li) => li.textContent);
  return {
    root,
    part,
    sent,
    site,
    picker,
    form,
    alert,
    rows,
    push: (next: BrowserProfiles) => push(next),
  };
}

describe('links from other apps setting', () => {
  it('lists each site with the profile it opens in', async () => {
    const t = setUp(() => Promise.resolve());
    expect(t.site.disabled).toBe(true);
    t.part?.show?.();
    await flush();
    expect(t.site.disabled).toBe(false);
    expect(t.rows()).toEqual(['*.contoso.comOpens in WorkRemove']);
    expect(t.picker.choices.map((c) => c.text)).toEqual(['Personal', 'Work']);
  });

  it('adds a rule and clears the field once main takes it', async () => {
    const t = setUp(() => Promise.resolve());
    t.part?.show?.();
    await flush();
    t.site.value = 'fabrikam.com';
    t.picker.value = 'p-1';
    t.form.requestSubmit();
    expect(t.sent).toEqual([
      { type: 'site-rule', site: 'fabrikam.com', profile: 'p-1' },
    ]);
    await flush();
    expect(t.site.value).toBe('');
    t.push(
      state(2, [
        { site: '*.contoso.com', profile: 'p-1' },
        { site: 'fabrikam.com', profile: 'p-1' },
      ]),
    );
    expect(t.rows()).toHaveLength(2);
  });

  it('keeps what was typed and says why when main refuses it', async () => {
    const t = setUp(() => Promise.reject(new Error('Type a site, such as x.')));
    t.part?.show?.();
    await flush();
    t.site.value = 'not a site';
    t.form.requestSubmit();
    await flush();
    expect(t.site.value).toBe('not a site');
    expect(t.alert.hidden).toBe(false);
    expect(t.alert.textContent).toContain('Type a site');
  });

  it('sends nothing for an empty field', async () => {
    const t = setUp(() => Promise.resolve());
    t.part?.show?.();
    await flush();
    t.site.value = '  ';
    t.form.requestSubmit();
    expect(t.sent).toEqual([]);
  });

  it('removes a rule, and keeps its row while focus is on it', async () => {
    const t = setUp(() => Promise.resolve());
    t.part?.show?.();
    await flush();
    const remove = t.root.querySelector<HTMLButtonElement>('li button')!;
    expect(remove.getAttribute('aria-label')).toBe('Remove *.contoso.com');
    remove.focus();
    // An answer that arrives while the button is focused waits.
    t.push(state(2, []));
    expect(t.rows()).toHaveLength(1);
    remove.click();
    expect(t.sent).toEqual([
      { type: 'remove-site-rule', site: '*.contoso.com' },
    ]);
    // Remove moved focus out of the list, so the next answer shows.
    t.push(state(3, []));
    expect(t.rows()).toEqual([]);
  });

  it('ignores an older answer', async () => {
    const t = setUp(() => Promise.resolve());
    t.push(state(5, []));
    t.part?.show?.();
    await flush();
    expect(t.rows()).toEqual([]);
  });
});
