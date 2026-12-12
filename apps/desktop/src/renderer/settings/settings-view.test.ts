// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import { groupSections, type SettingsSection } from './settings-section.ts';
import { createSettingsView, type SettingsNeed } from './settings-view.ts';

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
  const flags: SettingsNeed[][] = [];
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
    flag: (needs) => flags.push([...needs]),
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

  it('lands on the first of several parts that is there', () => {
    const t = setUp([section('backups', 'Data')]);
    t.view.show('backups#gone backups-control');
    expect(document.activeElement?.id).toBe('backups-control');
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
    expect(t.flags.at(-1)).toEqual([
      { id: 'about', label: 'About', reason: 'An update is ready to install.' },
    ]);
    attention!(undefined);
    expect(row.dataset.attention).toBeUndefined();
    expect(t.flags.at(-1)).toEqual([]);
  });

  it('lists the sections that need the user in the sidebar order, even one that asks while it draws', () => {
    const backups: SettingsSection = {
      ...section('backups', 'Data'),
      mount: (_root, context) => context.attention('The last backup failed.'),
    };
    let capture: ((reason: string | undefined) => void) | undefined;
    const shortcut: SettingsSection = {
      ...section('capture', 'General'),
      mount: (_root, context) => {
        capture = context.attention;
      },
    };
    const t = setUp([backups, shortcut]);
    capture!('Ctrl+Shift+Space is taken by another app.');
    expect(t.flags.at(-1)?.map((need) => need.id)).toEqual([
      'capture',
      'backups',
    ]);
    const row = t.root.querySelector<HTMLElement>('#settings-row-backups')!;
    expect(row.dataset.attention).toBe('true');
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

describe('settings search', () => {
  function searchable() {
    const appearance: SettingsSection = {
      ...section('appearance', 'General'),
      settings: [
        {
          label: 'Theme',
          help: 'Light or Dark.',
          anchor: 'appearance-control',
        },
      ],
    };
    const hide = vi.fn();
    const browser: SettingsSection = {
      ...section('browser', 'Apps', { hide }),
      settings: [
        { label: 'Downloads folder', anchor: 'browser-control' },
        { label: 'Default browser', anchor: 'browser-hidden' },
      ],
      mount: (root) => {
        const hidden = Object.assign(document.createElement('div'), {
          id: 'browser-hidden',
          hidden: true,
          told: null,
        });
        root.append(
          Object.assign(document.createElement('button'), {
            id: 'browser-control',
          }),
          hidden,
        );
        return { hide };
      },
    };
    const t = setUp([appearance, browser]);
    const field = t.root.querySelector<HTMLInputElement>('.settings-search')!;
    const type = (text: string) => {
      field.value = text;
      field.dispatchEvent(new Event('input'));
    };
    const hits = () =>
      [...t.root.querySelectorAll('.settings-hit-title')].map(
        (e) => e.textContent,
      );
    const body = t.root.querySelector<HTMLElement>('.settings-body')!;
    const key = (target: Element, init: KeyboardEventInit) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
    return { ...t, field, type, hits, body, key, hide };
  }

  it('shows the matching settings in place of the sections, words marked', () => {
    const t = searchable();
    t.view.show('browser');
    t.type('theme');
    expect(t.body.hidden).toBe(true);
    expect(t.hits()).toEqual(['Theme']);
    expect(t.root.querySelector('.settings-hit mark')?.textContent).toBe(
      'Theme',
    );
    expect(t.root.querySelector('[role="status"]')?.textContent).toBe(
      '1 setting matches.',
    );
    // The section on screen was left, so it closed what it opened.
    expect(t.hide).toHaveBeenCalledTimes(1);
  });

  it('opens a setting not shown yet on its section, keyboard on the title', () => {
    const t = searchable();
    t.view.show();
    t.type('default');
    expect(t.hits()).toEqual(['Default browser']);
    t.key(t.field, { key: 'Enter' });
    expect(t.view.current).toBe('browser');
    expect(document.activeElement?.id).toBe('settings-browser-title');
  });

  it('does not show the section from before when a hit opens another', () => {
    const show = vi.fn();
    const t = setUp([
      section('appearance', 'General', { show }),
      section('backups', 'Data'),
    ]);
    t.view.show();
    expect(show).toHaveBeenCalledTimes(1);
    const field = t.root.querySelector<HTMLInputElement>('.settings-search')!;
    field.value = 'backups';
    field.dispatchEvent(new Event('input'));
    t.root.querySelector<HTMLButtonElement>('.settings-hit')!.click();
    expect(t.view.current).toBe('backups');
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('opens a setting on Enter, with the keyboard on its control', () => {
    const t = searchable();
    t.view.show();
    t.type('downloads');
    t.key(t.field, { key: 'Enter' });
    expect(t.field.value).toBe('');
    expect(t.body.hidden).toBe(false);
    expect(t.view.current).toBe('browser');
    expect(document.activeElement?.id).toBe('browser-control');
    expect((document.activeElement as HTMLElement).dataset.found).toBe('true');
  });

  it('moves through the results with the arrows, and back to the box', () => {
    const t = searchable();
    t.view.show();
    t.type('brow');
    expect(t.hits()).toEqual([
      'Default browser',
      'Browser',
      'Downloads folder',
    ]);
    t.key(t.field, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toContain('Default browser');
    t.key(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toMatch(/^BrowserApps/);
    t.key(document.activeElement!, { key: 'ArrowUp' });
    t.key(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(t.field);
    t.root.querySelectorAll<HTMLButtonElement>('.settings-hit')[1]!.click();
    expect(t.view.current).toBe('browser');
    expect(document.activeElement?.id).toBe('settings-browser-title');
  });

  it('clears on Escape and shows the section again', () => {
    const t = searchable();
    t.view.show('browser');
    t.type('theme');
    t.key(t.field, { key: 'Escape' });
    expect(t.field.value).toBe('');
    expect(t.body.hidden).toBe(false);
    expect(t.pane('browser').hidden).toBe(false);
    expect(
      t.root.querySelector('.settings-results')?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('says when nothing matches and offers the Ctrl+K commands that do', () => {
    const t = searchable();
    const run = vi.fn();
    t.commands.add({ id: 'tasks.new', title: 'New task', run });
    t.view.show();
    t.type('new task');
    expect(t.hits()).toEqual([]);
    expect(t.root.querySelector('.empty-state-text')?.textContent).toBe(
      'No settings match “new task”.',
    );
    const offered = t.root.querySelector<HTMLButtonElement>(
      '.settings-hit-commands button',
    )!;
    expect(offered.textContent).toBe('New task');
    offered.click();
    expect(run).toHaveBeenCalledTimes(1);
    t.type('zzz');
    expect(t.root.querySelector('.settings-hits-note')?.textContent).toBe(
      'Press Ctrl K to search pages, tasks, mail and every command.',
    );
  });

  it('takes the keyboard to the box on Ctrl+F while Settings shows', () => {
    const t = searchable();
    t.key(document.body, { key: 'f', ctrlKey: true });
    expect(document.activeElement).not.toBe(t.field);
    t.view.show();
    t.field.value = 'theme';
    t.key(document.body, { key: 'f', ctrlKey: true });
    expect(document.activeElement).toBe(t.field);
    // Not behind a dialog.
    (document.activeElement as HTMLElement).blur();
    const backdrop = Object.assign(document.createElement('div'), {
      className: 'dialog-backdrop',
    });
    document.body.append(backdrop);
    t.key(document.body, { key: 'f', ctrlKey: true });
    expect(document.activeElement).not.toBe(t.field);
    backdrop.remove();
  });

  it('leaves Ctrl+F to a section’s own search while the keyboard is in it', () => {
    const help: SettingsSection = {
      ...section('help', 'Ariadne'),
      mount: (root) => {
        root.append(
          Object.assign(document.createElement('input'), {
            type: 'search',
            id: 'help-search',
          }),
        );
      },
    };
    const t = setUp([section('appearance', 'General'), help]);
    t.view.show('help');
    const own = t.root.querySelector<HTMLInputElement>('#help-search')!;
    own.focus();
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(own);
    t.root.querySelector<HTMLElement>('#settings-help-title')!.focus();
    t.root.querySelector<HTMLElement>('#settings-help-title')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(own);
    t.root.querySelector<HTMLButtonElement>('#settings-row-help')!.focus();
    t.root.querySelector<HTMLElement>('#settings-row-help')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement?.className).toContain('settings-search');
  });

  it('adds a palette command that opens the search', () => {
    const t = setUp([section('appearance', 'General')]);
    expect(t.commands.run('settings.search')).toBe(true);
    expect(t.opened).toEqual(['appearance']);
  });

  it('keeps a search when opened again, but not when a section is asked for', () => {
    const t = searchable();
    t.view.show();
    t.type('theme');
    t.view.hide();
    t.view.show();
    expect(t.field.value).toBe('theme');
    expect(document.activeElement).toBe(t.field);
    t.view.show('browser');
    expect(t.field.value).toBe('');
    expect(t.body.hidden).toBe(false);
    expect(t.pane('browser').hidden).toBe(false);
  });
});
