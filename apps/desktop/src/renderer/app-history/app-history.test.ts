// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { PLACES_CHANGED } from './app-history.ts';
import { settle, setUp } from './app-history-test-setup.ts';

describe('createAppHistory', () => {
  it('says when Back and Forward can step, and tells the window when that changes', async () => {
    const t = setUp();
    let changes = 0;
    const count = () => changes++;
    document.addEventListener(PLACES_CHANGED, count);
    const enabled = (id: string) =>
      t.shell.commands.list().some((command) => command.id === id);
    expect(enabled('history.back')).toBe(false);
    t.shell.leaveForPage('a');
    await settle();
    t.shell.showTasks();
    await settle();
    expect(changes).toBeGreaterThan(0);
    expect(enabled('history.back')).toBe(true);
    expect(enabled('history.forward')).toBe(false);
    const before = changes;
    t.shell.commands.run('history.back');
    await settle();
    expect(changes).toBeGreaterThan(before);
    expect(t.where()).toBe('page a');
    expect(enabled('history.forward')).toBe(true);
    t.shell.connected = false;
    expect(enabled('history.forward')).toBe(false);
    document.removeEventListener(PLACES_CHANGED, count);
  });

  it('steps back and forward through pages, tasks and views', async () => {
    const t = setUp();
    t.shell.leaveForPage('a');
    await settle();
    t.shell.showTasks();
    await settle();
    t.shell.showTasks('t1');
    await settle();
    t.shell.showView('chat');
    await settle();
    t.shell.leaveForPage('b');
    await settle();

    const visited: string[] = [];
    for (let i = 0; i < 5; i++) {
      await t.go('back');
      visited.push(t.where());
    }
    expect(visited).toEqual(['chat', 'tasks', 'tasks', 'page a', 'page a']);
    expect(t.shell.showTasks).toHaveBeenLastCalledWith(undefined);
    await t.go('forward');
    await t.go('forward');
    expect(t.shell.showTasks).toHaveBeenLastCalledWith('t1');
    await t.go('forward');
    await t.go('forward');
    expect(t.where()).toBe('page b');
  });

  it('adds one place for a change made in several steps', async () => {
    const t = setUp();
    t.shell.leaveForPage('a');
    await settle();
    // As showTasks does after leaving a view: the view goes, tasks come.
    t.shell.showView('runs');
    delete t.main.dataset.view;
    t.shell.showTasks();
    await settle();
    await t.go('back');
    expect(t.where()).toBe('page a');
  });

  it('drops the places ahead when the user goes somewhere new', async () => {
    const t = setUp();
    t.shell.leaveForPage('a');
    await settle();
    t.shell.showView('chat');
    await settle();
    await t.go('back');
    t.shell.showView('runs');
    await settle();
    await t.go('forward');
    expect(t.where()).toBe('runs');
    await t.go('back');
    expect(t.where()).toBe('page a');
  });

  it('skips a deleted page and brings back a project’s home', async () => {
    const t = setUp();
    t.projects.openHome('p1');
    await settle();
    t.shell.leaveForPage('a');
    await settle();
    t.shell.leaveForPage('b');
    await settle();
    t.shell.pagesById.delete('a');
    t.shell.selectedProject = undefined;
    await t.go('back');
    expect(t.projects.openHome).toHaveBeenLastCalledWith('p1');
    expect(t.where()).toBe('project-home');
  });

  it('notes a project switch on its home, and shows a home already chosen', async () => {
    const t = setUp();
    t.projects.openHome('p1');
    await settle();
    // Switching from the rail keeps the home, for the new project.
    t.switchProject('p2');
    await settle();
    await t.go('back');
    expect(t.projects.openHome).toHaveBeenLastCalledWith('p1');
    await t.go('forward');
    expect(t.projects.openHome).toHaveBeenLastCalledWith('p2');
    t.shell.showView('chat');
    await settle();
    await t.go('back');
    expect(t.projects.showHome).toHaveBeenCalledTimes(1);
    expect(t.projects.openHome).toHaveBeenCalledTimes(3);
  });

  it('notes the list for a task that is gone', async () => {
    const t = setUp();
    t.shell.showView('chat');
    await settle();
    t.shell.showTasks('deleted');
    await settle();
    t.shell.showView('runs');
    await settle();
    await t.go('back');
    expect(t.shell.showTasks).toHaveBeenLastCalledWith(undefined);
  });

  it('leaves a page’s versions for that page on Back', async () => {
    const t = setUp();
    t.shell.showView('chat');
    await settle();
    t.shell.leaveForPage('a');
    await settle();
    t.main.dataset.view = 'history';
    await settle();
    await t.go('back');
    expect(t.where()).toBe('page a');
    await t.go('back');
    expect(t.where()).toBe('chat');
  });

  it('offers Go back and Go forward in the palette when they can step', async () => {
    const t = setUp();
    const titles = () => t.shell.commands.list().map((c) => c.title);
    expect(titles()).not.toContain('Go back');
    t.shell.showView('chat');
    await settle();
    t.shell.showView('runs');
    await settle();
    expect(titles()).toContain('Go back');
    expect(titles()).not.toContain('Go forward');
    t.shell.commands.run('history.back');
    await settle();
    expect(t.where()).toBe('chat');
    expect(titles()).toContain('Go forward');
  });
});
