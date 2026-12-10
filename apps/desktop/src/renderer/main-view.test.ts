// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createMainView } from './main-view.ts';

function setUp(connected?: () => boolean) {
  const main = document.createElement('main');
  const button = document.createElement('button');
  let visible = false;
  const view = {
    get visible() {
      return visible;
    },
    show: vi.fn<(target?: string) => Promise<void>>(() => {
      visible = true;
      return Promise.resolve();
    }),
    hide: vi.fn(() => (visible = false)),
  };
  const showPages = vi.fn();
  const beforeShow = vi.fn();
  const run = vi.fn();
  const switcher = createMainView({
    name: 'runs',
    main,
    button,
    view,
    showPages,
    beforeShow,
    run,
    ...(connected ? { connected } : {}),
  });
  return { main, button, view, showPages, beforeShow, run, switcher };
}

describe('createMainView', () => {
  it('shows the view in place of the page, pressed in the sidebar', () => {
    const t = setUp();
    t.switcher.show('run-1');
    expect(t.showPages).toHaveBeenCalled();
    expect(t.beforeShow).toHaveBeenCalled();
    expect(t.view.show).toHaveBeenCalledWith('run-1');
    expect(t.run).toHaveBeenCalled();
    expect(t.main.dataset.view).toBe('runs');
    expect(t.button.getAttribute('aria-pressed')).toBe('true');
    t.switcher.hide();
    expect(t.main.dataset.view).toBeUndefined();
    expect(t.button.getAttribute('aria-pressed')).toBe('false');
  });

  it('leaves another view’s data-view alone when hidden', () => {
    const t = setUp();
    t.switcher.show();
    t.main.dataset.view = 'tasks';
    t.switcher.hide();
    expect(t.main.dataset.view).toBe('tasks');
  });

  it('toggles with its sidebar row', () => {
    const t = setUp();
    t.button.click();
    expect(t.view.visible).toBe(true);
    t.button.click();
    expect(t.showPages).toHaveBeenCalledTimes(2);
  });

  it('needs the host when asked to, and disables its row without it', () => {
    let connected = false;
    const t = setUp(() => connected);
    t.switcher.show();
    expect(t.view.show).not.toHaveBeenCalled();
    connected = true;
    t.switcher.show();
    connected = false;
    t.switcher.hide();
    expect(t.button.disabled).toBe(true);
  });
});
