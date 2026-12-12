// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { upcomingView } from './upcoming/upcoming-switch.ts';
import { shortcutGroups } from './shortcut-sheet/shortcut-list.ts';
import { createCommandRegistry } from './commands/registry.ts';
import { watchSlowWindow } from './diagnostics/slow-window.ts';
import { createMainViews, type MainViewSpec } from './main-view.ts';

const RUNS: MainViewSpec = {
  name: 'runs',
  label: 'Claude Code',
  title: 'Runs',
  icon: 'agents',
  region: 'Claude Code runs',
  className: 'view wide',
  needsHost: true,
};

function fakeView() {
  let visible = false;
  return {
    get visible() {
      return visible;
    },
    show: vi.fn<(target?: string) => Promise<void>>(() => {
      visible = true;
      return Promise.resolve();
    }),
    hide: vi.fn(() => (visible = false)),
    setConnected: vi.fn<(connected: boolean) => void>(),
    catchUp: vi.fn(() => Promise.resolve()),
  };
}

function setUp() {
  document.body.replaceChildren();
  const nav = document.createElement('nav');
  nav.innerHTML =
    '<button id="open-search"></button><button id="open-ai"></button>';
  const main = document.createElement('main');
  document.body.append(nav, main);
  let connected = true;
  const showPages = vi.fn();
  const beforeShow = vi.fn();
  const run = vi.fn();
  const commands = createCommandRegistry(() => {});
  const views = createMainViews({
    commands,
    main,
    nav,
    showPages,
    beforeShow,
    connected: () => connected,
    run,
  });
  const view = fakeView();
  const runs = views.add(RUNS, () => view);
  const row = document.querySelector<HTMLButtonElement>('#open-runs')!;
  return {
    main,
    nav,
    row,
    view,
    runs,
    views,
    showPages,
    beforeShow,
    run,
    commands,
    setConnected: (value: boolean) => (connected = value),
  };
}

describe('createMainViews', () => {
  it('shows the Upcoming key on its row, command and shortcut sheet', () => {
    const t = setUp();
    const view = fakeView();
    t.views.add(upcomingView.spec, () => view);
    expect(
      t.nav.querySelector('#open-upcoming')?.getAttribute('title'),
    ).toContain('Ctrl Shift D');
    const commands = t.commands.list();
    expect(commands.find((c) => c.title === 'Open Upcoming')?.key).toBe(
      'shift+d',
    );
    expect(
      shortcutGroups({ commands, mac: false, capture: undefined }).flatMap(
        (group) => group.entries,
      ),
    ).toContainEqual({ what: 'Open Upcoming', keys: ['Mod-Shift-d'] });
    t.commands.run('view.upcoming');
    expect(view.show).toHaveBeenCalled();
  });

  it('adds the sidebar row and the root a view draws in', () => {
    const t = setUp();
    expect(t.row.textContent).toBe('Claude Code');
    expect(t.row.title).toBe('Runs');
    expect(t.row.getAttribute('aria-pressed')).toBe('false');
    // Off until the host connects.
    expect(t.row.disabled).toBe(true);
    const root = t.main.querySelector('#runs')!;
    expect(root.className).toBe('view wide');
    expect(root.getAttribute('aria-label')).toBe('Claude Code runs');
    expect(root.hasAttribute('hidden')).toBe(true);
  });

  it('puts a row before the one it names', () => {
    const t = setUp();
    t.views.add(
      { ...RUNS, name: 'home', before: 'open-search', after: 'open-ai' },
      fakeView,
    );
    const ids = [...t.nav.children].map((row) => row.id);
    expect(ids.slice(0, 3)).toEqual(['open-home', 'open-search', 'open-ai']);
  });

  it("draws a row's icon, words and key, with the key in its tooltip", () => {
    const t = setUp();
    t.views.add(
      {
        ...RUNS,
        name: 'chat',
        label: 'Chat',
        title: 'Ask',
        shortcut: 'Ctrl J',
      },
      fakeView,
    );
    const row = t.nav.querySelector<HTMLButtonElement>('#open-chat')!;
    expect(row.querySelector('.icon-glyph')?.getAttribute('data-icon')).toBe(
      'agents',
    );
    expect(row.querySelector('.nav-label')?.textContent).toBe('Chat');
    expect(row.querySelector('kbd')?.textContent).toBe('Ctrl J');
    expect(row.title).toBe('Ask (Ctrl J)');
    expect(t.row.title).toBe('Runs');
    expect(t.row.querySelector('kbd')).toBeNull();
  });

  it('puts a row after the one it names, or at the end', () => {
    const t = setUp();
    t.views.add(
      {
        name: 'chat',
        label: 'Chat',
        title: 'Chat',
        icon: 'chat',
        after: 'open-ai',
        region: 'Chat',
        needsHost: true,
      },
      fakeView,
    );
    t.views.add({ ...RUNS, name: 'browser', needsHost: false }, fakeView);
    const ids = [...t.nav.children].map((row) => row.id);
    expect(ids).toEqual([
      'open-search',
      'open-ai',
      'open-chat',
      'open-runs',
      'open-browser',
    ]);
    expect(t.main.querySelector('#chat')!.hasAttribute('class')).toBe(false);
    expect(
      t.nav.querySelector<HTMLButtonElement>('#open-browser')!.disabled,
    ).toBe(false);
  });

  it('shows the view in place of the page, pressed in the sidebar', () => {
    const t = setUp();
    t.runs.show('run-1');
    expect(t.showPages).toHaveBeenCalled();
    expect(t.beforeShow).toHaveBeenCalled();
    expect(t.view.show).toHaveBeenCalledWith('run-1');
    expect(t.run).toHaveBeenCalled();
    expect(t.main.dataset.view).toBe('runs');
    expect(t.row.getAttribute('aria-pressed')).toBe('true');
    expect(t.views.anyVisible).toBe(true);
    t.views.hideAll();
    expect(t.main.dataset.view).toBeUndefined();
    expect(t.row.getAttribute('aria-pressed')).toBe('false');
    expect(t.views.anyVisible).toBe(false);
  });

  it('shows a view by its name, and ignores a name it does not know', () => {
    const t = setUp();
    t.views.show('nowhere');
    expect(t.view.show).not.toHaveBeenCalled();
    t.views.show('runs');
    expect(t.view.show).toHaveBeenCalledWith(undefined);
    expect(t.main.dataset.view).toBe('runs');
  });

  it('leaves another view’s data-view alone when hidden', () => {
    const t = setUp();
    t.runs.show();
    t.main.dataset.view = 'tasks';
    t.runs.hide();
    expect(t.main.dataset.view).toBe('tasks');
  });

  it('toggles with its sidebar row', () => {
    const t = setUp();
    t.views.setConnected(true);
    t.row.click();
    expect(t.view.visible).toBe(true);
    t.row.click();
    expect(t.showPages).toHaveBeenCalledTimes(2);
  });

  it('runs a view’s own step each time it is hidden', () => {
    const t = setUp();
    const afterHide = vi.fn();
    const chat = t.views.add({ ...RUNS, name: 'chat' }, fakeView, {
      afterHide,
    });
    chat.hide();
    expect(afterHide).not.toHaveBeenCalled();
    chat.show();
    t.views.hideAll();
    expect(afterHide).toHaveBeenCalledTimes(1);
  });

  it('shows a row’s shortcut and lets the view decide what its row does', () => {
    const t = setUp();
    const rowClick = vi.fn();
    t.views.add(
      { ...RUNS, name: 'chat', label: 'Assistant', shortcut: 'Ctrl J' },
      fakeView,
      { rowClick },
    );
    t.views.setConnected(true);
    const row = document.querySelector<HTMLButtonElement>('#open-chat')!;
    expect(row.querySelector('kbd')?.textContent).toBe('Ctrl J');
    expect(row.textContent).toBe('AssistantCtrl J');
    row.click();
    expect(rowClick).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#chat')!.hasAttribute('hidden')).toBe(true);
  });

  it('can open from a button elsewhere instead of a new row', () => {
    const t = setUp();
    const footer = document.createElement('button');
    footer.id = 'open-settings';
    document.body.append(footer);
    const settings = fakeView();
    t.views.add(
      {
        ...RUNS,
        name: 'settings',
        label: 'Settings',
        needsHost: false,
        keywords: ['preferences'],
      },
      () => settings,
      { row: footer },
    );
    expect(t.nav.querySelectorAll('#open-settings')).toHaveLength(0);
    footer.click();
    expect(settings.visible).toBe(true);
    expect(footer.getAttribute('aria-pressed')).toBe('true');
    const open = t.commands.all().find((c) => c.id === 'view.settings');
    expect(open?.keywords).toContain('preferences');
  });

  it('keeps a view open when its row only opens it, as Home’s does', () => {
    const t = setUp();
    t.views.setConnected(true);
    const homeButton = document.createElement('button');
    document.body.append(homeButton);
    const home = fakeView();
    t.views.add({ ...RUNS, name: 'home', needsHost: false }, () => home, {
      row: homeButton,
      keepOpen: true,
    });
    homeButton.click();
    homeButton.click();
    expect(home.visible).toBe(true);
    expect(home.show).toHaveBeenCalledTimes(1);
    expect(homeButton.getAttribute('aria-pressed')).toBe('true');
    // Only the click that opened it left the page.
    expect(t.showPages).toHaveBeenCalledTimes(1);
  });

  it('needs the host when asked to, and turns its row off without it', () => {
    const t = setUp();
    t.setConnected(false);
    t.runs.show();
    expect(t.view.show).not.toHaveBeenCalled();
    t.setConnected(true);
    t.runs.show();
    t.setConnected(false);
    t.views.setConnected(false);
    // A view that shows keeps its row, so the user can leave it.
    expect(t.row.disabled).toBe(false);
    expect(t.view.setConnected).toHaveBeenCalledWith(false);
    t.runs.hide();
    expect(t.row.disabled).toBe(true);
    t.views.setConnected(true);
    expect(t.row.disabled).toBe(false);
  });

  it('adds an Open command that shows the view while the host is there', () => {
    const t = setUp();
    t.setConnected(false);
    expect(t.commands.list()).toEqual([]);
    t.setConnected(true);
    expect(t.commands.list().map((c) => c.title)).toEqual(['Open Claude Code']);
    expect(t.commands.run('view.runs')).toBe(true);
    expect(t.view.show).toHaveBeenCalled();
    expect(t.main.dataset.view).toBe('runs');
  });

  it('lets every view catch up after a reconnect', async () => {
    const t = setUp();
    await t.views.catchUp();
    expect(t.view.catchUp).toHaveBeenCalled();
  });

  it('logs a view that took over 300 ms to show its content as slow', async () => {
    let time = 0;
    const call = vi.fn(() => Promise.resolve({}));
    const watch = watchSlowWindow({ call } as never, {
      now: () => time,
      afterPaint: (then) => then(),
    });
    const t = setUp();
    let loaded!: () => void;
    t.view.show.mockImplementationOnce(
      () => new Promise<void>((resolve) => (loaded = resolve)),
    );
    t.runs.show();
    time = 450;
    loaded();
    await Promise.resolve();
    await Promise.resolve();
    watch.stop();
    expect(call).toHaveBeenCalledWith(
      'diagnostics.record',
      expect.objectContaining({
        kind: 'slow',
        message: 'Opening Claude Code took 450 ms',
        details: { view: 'runs', ms: '450' },
      }),
    );
  });

  it('opens a rowless view from its command only, with no sidebar row', () => {
    const t = setUp();
    const view = fakeView();
    const gallery = t.views.add(
      {
        ...RUNS,
        name: 'gallery',
        label: 'gallery',
        rowless: true,
        needsHost: false,
      },
      () => view,
    );
    expect(t.nav.querySelector('#open-gallery')).toBeNull();
    expect(document.querySelector('#open-gallery')).toBeNull();
    expect(t.commands.run('view.gallery')).toBe(true);
    expect(view.visible).toBe(true);
    expect(t.main.dataset.view).toBe('gallery');
    gallery.hide();
    expect(t.main.dataset.view).toBeUndefined();
  });
});
