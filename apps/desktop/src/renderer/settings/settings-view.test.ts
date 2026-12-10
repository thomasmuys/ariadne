// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import { groupSections, type SettingsSection } from './settings-section.ts';
import { createSettingsView } from './settings-view.ts';

function section(
  id: string,
  group: SettingsSection['group'],
  part: ReturnType<SettingsSection['mount']> = {},
): SettingsSection {
  return {
    id,
    label: id[0]!.toUpperCase() + id.slice(1),
    group,
    mount: vi.fn((root: HTMLElement) => {
      root.append(
        Object.assign(document.createElement('button'), {
          id: `${id}-control`,
        }),
      );
      return part;
    }),
  };
}

function setUp(sections: SettingsSection[]) {
  document.body.replaceChildren();
  const root = document.createElement('section');
  root.hidden = true;
  document.body.append(root);
  const commands = createCommandRegistry(() => {});
  const flags: (string | undefined)[] = [];
  const opened: string[] = [];
  const view = createSettingsView({
    root,
    sections,
    context: {
      api: {} as never,
      commands,
      onError: vi.fn(),
      connected: () => true,
      open: (id) => opened.push(id),
      openView: vi.fn(),
    },
    flag: (reason) => flags.push(reason),
  });
  const rows = () =>
    [...root.querySelectorAll<HTMLButtonElement>('.settings-row')].map(
      (row) => row.textContent,
    );
  const pane = (id: string) =>
    root.querySelector<HTMLElement>(`#settings-${id}`)!;
  return { root, view, commands, flags, opened, rows, pane };
}

describe('groupSections', () => {
  it('orders sections by group, keeps their order within one, and skips empty groups', () => {
    const grouped = groupSections([
      section('backups', 'Data'),
      section('appearance', 'General'),
      section('capture', 'General'),
    ]);
    expect(grouped.map((g) => [g.group, g.sections.map((s) => s.id)])).toEqual([
      ['General', ['appearance', 'capture']],
      ['Data', ['backups']],
    ]);
  });
});

describe('settings view', () => {
  it('opens on a part of a section named after #, and takes focus there', () => {
    const t = setUp([
      section('appearance', 'General'),
      section('backups', 'Data'),
    ]);
    t.view.show('backups#backups-control');
    expect(t.pane('backups').hidden).toBe(false);
    expect(document.activeElement?.id).toBe('backups-control');
    // A part that isn't there leaves the focus on the section's title.
    t.view.show('appearance#nothing');
    expect(document.activeElement?.id).toBe('settings-appearance-title');
  });

  it('lists the sections under their groups and shows the first one', () => {
    const t = setUp([
      section('backups', 'Data'),
      section('appearance', 'General'),
    ]);
    expect(
      [...t.root.querySelectorAll('.settings-nav > *')].map(
        (e) => e.textContent,
      ),
    ).toEqual(['General', 'Appearance', 'Data', 'Backups']);
    t.view.show();
    expect(t.view.visible).toBe(true);
    expect(t.pane('backups').hidden).toBe(false);
    expect(t.pane('appearance').hidden).toBe(true);
    expect(document.activeElement?.id).toBe('settings-row-backups');
  });

  it('opens on a section it is asked for, with the keyboard on its title', () => {
    const show = vi.fn();
    const t = setUp([
      section('appearance', 'General'),
      section('assistant', 'AI', { show }),
    ]);
    t.view.show('assistant');
    expect(t.view.current).toBe('assistant');
    expect(t.pane('assistant').hidden).toBe(false);
    expect(document.activeElement?.id).toBe('settings-assistant-title');
    expect(show).toHaveBeenCalledTimes(1);
    expect(
      t.root
        .querySelector('#settings-row-assistant')!
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('keeps the section it showed last when opened without one', () => {
    const t = setUp([
      section('appearance', 'General'),
      section('mail', 'Apps'),
    ]);
    t.view.show('mail');
    t.view.hide();
    t.view.show('nothing-like-this');
    expect(t.view.current).toBe('mail');
  });

  it('switches sections from the sidebar and with Up and Down', () => {
    const t = setUp([
      section('appearance', 'General'),
      section('capture', 'General'),
      section('backups', 'Data'),
    ]);
    t.view.show();
    t.root.querySelector<HTMLButtonElement>('#settings-row-backups')!.click();
    expect(t.pane('backups').hidden).toBe(false);
    const down = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
    });
    document.activeElement!.dispatchEvent(down);
    expect(t.view.current).toBe('appearance');
    expect(document.activeElement?.id).toBe('settings-row-appearance');
  });

  it('tells a section it is left, when another shows or Settings closes', () => {
    const hide = vi.fn();
    const t = setUp([
      section('calendars', 'Apps', { hide }),
      section('backups', 'Data'),
    ]);
    t.view.show('calendars');
    t.view.show('backups');
    expect(hide).toHaveBeenCalledTimes(1);
    t.view.show('calendars');
    t.view.hide();
    expect(hide).toHaveBeenCalledTimes(2);
  });

  it('marks a section and the Settings button while it needs the user', () => {
    let attention: ((reason: string | undefined) => void) | undefined;
    const update: SettingsSection = {
      ...section('about', 'Ariadne'),
      mount: (_root, context) => {
        attention = context.attention;
      },
    };
    const t = setUp([section('appearance', 'General'), update]);
    attention!('An update is ready to install.');
    const row = t.root.querySelector<HTMLElement>('#settings-row-about')!;
    expect(row.dataset.attention).toBe('true');
    expect(row.getAttribute('aria-description')).toBe(
      'An update is ready to install.',
    );
    expect(t.flags.at(-1)).toBe('An update is ready to install.');
    attention!(undefined);
    expect(row.dataset.attention).toBeUndefined();
    expect(t.flags.at(-1)).toBeUndefined();
  });

  it('adds a palette command for each section', () => {
    const t = setUp([section('backups', 'Data')]);
    const command = t.commands.all().find((c) => c.id === 'settings.backups');
    expect(command?.title).toBe('Open Settings: Backups');
    command?.run();
    expect(t.opened).toEqual(['backups']);
  });

  it('loads the shown section again when the host comes back', () => {
    const show = vi.fn();
    const setConnected = vi.fn();
    const t = setUp([section('mail', 'Apps', { show, setConnected })]);
    t.view.show();
    t.view.setConnected?.(true);
    expect(setConnected).toHaveBeenCalledWith(true);
    expect(show).toHaveBeenCalledTimes(2);
  });
});
