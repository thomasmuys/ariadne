// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import type { Picker } from '../picker/picker.ts';
import { agentsSection } from '../runs/queue-limit.ts';
import { calendarsSection } from '../calendars/calendars-section.ts';
import { mailSection } from '../mail/mail-section.ts';
import { SETTINGS_SECTIONS } from './sections.ts';
import {
  SETTINGS_GROUPS,
  type SettingsContext,
  type SettingsPart,
  type SettingsSection,
} from './settings-section.ts';

/** Mounts one section with `call` as the host, and `online` for the connection. */
function mount(
  section: SettingsSection,
  call: (method: string, params?: unknown) => Promise<unknown>,
  online = { value: true },
) {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const errors: unknown[] = [];
  const context: SettingsContext = {
    api: { call, onHostEvent: () => () => {} } as never,
    commands: { run: vi.fn() } as never,
    onError: (error) => errors.push(error),
    connected: () => online.value,
    attention: vi.fn(),
    title: document.createElement('h2'),
    open: vi.fn(),
    openView: vi.fn(),
  };
  const part: SettingsPart = section.mount(root, context) ?? {};
  return { root, part, errors };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('the Settings sections', () => {
  it('have ids of their own, since those become element and command ids', () => {
    const ids = SETTINGS_SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const section of SETTINGS_SECTIONS)
      expect(SETTINGS_GROUPS).toContain(section.group);
  });
});

/**
 * A host bridge that never answers: every call waits, every subscription
 * does nothing, so a section draws only what it draws at start.
 */
const silentApi = new Proxy(
  {},
  {
    get: (_target, name) =>
      String(name).startsWith('on')
        ? () => () => {}
        : () => new Promise(() => {}),
  },
);

describe('each setting the Settings search finds', () => {
  it.each(SETTINGS_SECTIONS.filter((s) => s.settings?.length))(
    '$label: each opens on an element the section draws',
    (section) => {
      const root = document.createElement('div');
      document.body.replaceChildren(root);
      section.mount(root, {
        api: silentApi as never,
        commands: createCommandRegistry(() => {}),
        onError: vi.fn(),
        connected: () => true,
        attention: vi.fn(),
        title: document.createElement('h2'),
        open: vi.fn(),
        openView: vi.fn(),
      });
      for (const { anchor } of section.settings ?? [])
        expect(root.querySelector(`#${anchor}`), anchor).not.toBeNull();
    },
  );
});

describe('Agents', () => {
  it('loads the queue limit when shown, and asks nothing while offline', async () => {
    const online = { value: false };
    const call = vi.fn((method: string) =>
      Promise.resolve(
        method === 'runs.queueLimit'
          ? { limit: 2 }
          : [
              {
                id: 'p1',
                name: 'Game',
                cloudRuns: true,
                codexCloudRuns: false,
                archivedAt: null,
              },
            ],
      ),
    );
    const t = mount(agentsSection, call, online);
    const select = t.root.querySelector<Picker>('#queue-limit')!;
    t.part.show?.();
    expect(call).not.toHaveBeenCalled();
    expect(select.disabled).toBe(true);
    online.value = true;
    t.part.show?.();
    await flush();
    expect(select.value).toBe('2');
    expect(select.disabled).toBe(false);
    const cloud = t.root.querySelector<HTMLInputElement>(
      '.cloud-runs-list input',
    )!;
    expect(cloud.checked).toBe(true);
    expect(cloud.getAttribute('aria-label')).toBe('Game: Claude Code');
    const codex = t.root.querySelectorAll<HTMLInputElement>(
      '.cloud-runs-list input',
    )[1]!;
    expect(codex.checked).toBe(false);
    expect(codex.getAttribute('aria-label')).toBe('Game: Codex');
    cloud.checked = false;
    cloud.dispatchEvent(new Event('change'));
    expect(call).toHaveBeenCalledWith('projects.update', {
      id: 'p1',
      cloudRuns: false,
    });
    codex.checked = true;
    codex.dispatchEvent(new Event('change'));
    expect(call).toHaveBeenCalledWith('projects.update', {
      id: 'p1',
      codexCloudRuns: true,
    });
    t.part.setConnected?.(false);
    expect(select.disabled).toBe(true);
    expect(
      t.root.querySelector<HTMLInputElement>('.cloud-runs-list input')!
        .disabled,
    ).toBe(true);
  });
});

describe('Calendars', () => {
  it('closes its dialog when the section is left', async () => {
    const call = vi.fn(() => Promise.resolve([]));
    const t = mount(calendarsSection, call);
    t.part.show?.();
    await flush();
    expect(call).toHaveBeenCalledWith('calendars.list');
    expect(t.root.querySelector('.settings-status')?.textContent).toBe(
      'No calendars yet.',
    );
    t.root
      .querySelector<HTMLButtonElement>('.settings-actions button')!
      .click();
    const dialog = document.querySelector<HTMLElement>('.calendars-backdrop')!;
    expect(dialog.hidden).toBe(false);
    t.part.hide?.();
    expect(dialog.hidden).toBe(true);
  });
});

describe('Mail', () => {
  it('keeps the newest answer when an older one lands last', async () => {
    const answers: ((status: unknown) => void)[] = [];
    const call = vi.fn(() => new Promise((resolve) => answers.push(resolve)));
    const t = mount(mailSection, call);
    t.part.show?.();
    t.part.show?.();
    const account = {
      host: 'imap.example.com',
      port: 993,
      user: 'new@example.com',
      smtp: null,
      signIn: 'password',
    };
    answers[1]!({ account, state: 'ready', syncedAt: null });
    await flush();
    answers[0]!({ account: null, state: 'none', syncedAt: null });
    await flush();
    expect(t.root.querySelector('.settings-status')?.textContent).toBe(
      'Connected as new@example.com.',
    );
  });
});
