// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_PROFILE_ID,
  type BrowserProfiles,
  type ProfileAction,
} from '../../browser-tabs/profiles.ts';
import type { Picker } from '../picker/picker.ts';
import {
  agentProfileChoices,
  mountAgentsProfileSetting,
} from './agents-profile-setting.ts';

const state = (version: number, agentProfile: string): BrowserProfiles => ({
  version,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-1', name: 'Work' },
  ],
  agentProfile,
  siteRules: [],
});

afterEach(() => {
  document.body.replaceChildren();
});

function setUp(answer: (action: ProfileAction) => Promise<void>) {
  const root = document.createElement('div');
  document.body.append(root);
  let push: (next: BrowserProfiles) => void = () => undefined;
  const sent: ProfileAction[] = [];
  const part = mountAgentsProfileSetting(root, {
    getBrowserProfiles: vi.fn(() =>
      Promise.resolve(state(1, AGENT_PROFILE_ID)),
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
  const picker = root.querySelector<Picker>('#browser-agent-profile')!;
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
    push: (next: BrowserProfiles) => push(next),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('agents profile setting', () => {
  it("lists agents' own profile first, then the user's", () => {
    expect(
      agentProfileChoices(state(1, AGENT_PROFILE_ID)).map((c) => c.text),
    ).toEqual(['Agents’ own profile', 'Personal', 'Work']);
  });

  it('shows where agents browse and sends a new choice', async () => {
    const t = setUp(() => Promise.resolve());
    expect(t.picker.disabled).toBe(true);
    t.part?.show?.();
    await flush();
    expect(t.picker.disabled).toBe(false);
    expect(t.picker.value).toBe(AGENT_PROFILE_ID);
    expect(t.root.textContent).toContain('signed out of every site');
    t.pick('p-1');
    expect(t.sent).toEqual([{ type: 'agent-profile', id: 'p-1' }]);
    expect(t.root.textContent).toContain('your Work profile');
    t.push(state(2, 'p-1'));
    await flush();
    expect(t.picker.value).toBe('p-1');
  });

  it('keeps a choice on its way over an older state', async () => {
    let answer: () => void = () => undefined;
    const t = setUp(
      () => new Promise<void>((resolve) => (answer = () => resolve())),
    );
    t.push(state(2, AGENT_PROFILE_ID));
    t.pick('personal');
    // Another window's older news must not flip the choice back.
    t.push(state(3, AGENT_PROFILE_ID));
    expect(t.picker.value).toBe('personal');
    t.push(state(4, 'personal'));
    answer();
    await flush();
    expect(t.picker.value).toBe('personal');
  });

  it('goes back and says why when the choice is refused', async () => {
    const t = setUp(() =>
      Promise.reject(new Error('That profile no longer exists.')),
    );
    t.push(state(2, AGENT_PROFILE_ID));
    t.pick('p-1');
    await flush();
    expect(t.picker.value).toBe(AGENT_PROFILE_ID);
    expect(t.alert.hidden).toBe(false);
    expect(t.alert.textContent).toBe('That profile no longer exists.');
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
    t.push(state(2, AGENT_PROFILE_ID));
    t.pick('personal');
    t.pick('p-1');
    answers[0]!(false);
    await flush();
    expect(t.alert.hidden).toBe(true);
    expect(t.picker.value).toBe('p-1');
    answers[1]!(true);
    t.push(state(3, 'p-1'));
    await flush();
    expect(t.alert.hidden).toBe(true);
    expect(t.picker.value).toBe('p-1');
  });

  it('shows what main has when the choice on its way was deleted', () => {
    const t = setUp(() => new Promise<void>(() => undefined));
    t.push(state(2, AGENT_PROFILE_ID));
    t.pick('p-1');
    t.push({
      version: 3,
      profiles: [{ id: 'personal', name: 'Personal' }],
      agentProfile: AGENT_PROFILE_ID,
      siteRules: [],
    });
    expect(t.picker.value).toBe(AGENT_PROFILE_ID);
  });

  it('follows a profile renamed or deleted elsewhere', () => {
    const t = setUp(() => Promise.resolve());
    t.push(state(2, 'p-1'));
    t.push({
      version: 3,
      profiles: [
        { id: 'personal', name: 'Personal' },
        { id: 'p-1', name: 'Clients' },
      ],
      agentProfile: 'p-1',
      siteRules: [],
    });
    expect(t.root.textContent).toContain('your Clients profile');
    t.push({
      version: 4,
      profiles: [{ id: 'personal', name: 'Home' }],
      agentProfile: AGENT_PROFILE_ID,
      siteRules: [],
    });
    expect(t.picker.choices.map((c) => c.text)).toEqual([
      'Agents’ own profile',
      'Home',
    ]);
    expect(t.picker.value).toBe(AGENT_PROFILE_ID);
  });
});
