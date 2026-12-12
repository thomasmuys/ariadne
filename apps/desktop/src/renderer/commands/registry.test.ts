// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { onAction, type TipAction } from '../tips/actions.ts';
import {
  createCommandRegistry,
  keyLabel,
  type Command,
  type CommandKey,
} from './registry.ts';

const command = (title: string, extra: Partial<Command> = {}): Command => ({
  id: title.toLowerCase().replaceAll(' ', '.'),
  title,
  run: vi.fn(),
  ...extra,
});

function setUp() {
  const keys = new Map<CommandKey, () => void>();
  const registry = createCommandRegistry((key, run) => keys.set(key, run));
  return { registry, press: (key: CommandKey) => keys.get(key)?.() };
}

describe('createCommandRegistry', () => {
  it('lists commands in the order they were added, fixed ones first', () => {
    const { registry } = setUp();
    registry.addSource(() => [command('Switch to project Loom')]);
    registry.add(command('New page'), command('New task'));
    expect(registry.list().map((c) => c.title)).toEqual([
      'New page',
      'New task',
      'Switch to project Loom',
    ]);
  });

  it('asks a source again each time, so its commands follow the data', () => {
    const { registry } = setUp();
    let projects = ['Loom'];
    registry.addSource(() => projects.map((p) => command(`Switch to ${p}`)));
    expect(registry.list()).toHaveLength(1);
    projects = ['Loom', 'Weave'];
    expect(registry.list().map((c) => c.title)).toEqual([
      'Switch to Loom',
      'Switch to Weave',
    ]);
    expect(registry.run('switch.to.weave')).toBe(true);
  });

  it('leaves out and does not run commands that are off', () => {
    const { registry } = setUp();
    let connected = false;
    const newTask = command('New task', { enabled: () => connected });
    registry.add(newTask);
    expect(registry.list()).toEqual([]);
    // The shortcut sheet still shows it.
    expect(registry.all()).toEqual([newTask]);
    expect(registry.run('new.task')).toBe(false);
    expect(newTask.run).not.toHaveBeenCalled();
    connected = true;
    expect(registry.run('new.task')).toBe(true);
    expect(newTask.run).toHaveBeenCalledTimes(1);
    expect(registry.run('missing')).toBe(false);
  });

  it('runs a command from its key only while it is on', () => {
    const { registry, press } = setUp();
    let connected = false;
    const today = command('Open Today', { key: 'd', enabled: () => connected });
    registry.add(today);
    press('d');
    expect(today.run).not.toHaveBeenCalled();
    connected = true;
    const heard: TipAction[] = [];
    const stop = onAction((action) => heard.push(action));
    press('d');
    stop();
    expect(today.run).toHaveBeenCalledTimes(1);
    // Tips hear that the key was used, so a tip about it never shows.
    expect(heard).toEqual([`key:${today.id}`]);
  });

  it('refuses a second command with the same id or key', () => {
    const { registry } = setUp();
    registry.add(command('Ask AI', { key: 'j' }));
    expect(() => registry.add(command('Ask AI'))).toThrow(/already/);
    expect(() => registry.add(command('Open Journal', { key: 'j' }))).toThrow(
      /already/,
    );
  });
});

describe('keyLabel', () => {
  it('reads as the platform writes command keys', () => {
    expect(keyLabel('d', false)).toBe('Ctrl D');
    expect(keyLabel('d', true)).toBe('⌘D');
    expect(keyLabel('shift+u', false)).toBe('Ctrl Shift U');
    expect(keyLabel('shift+u', true)).toBe('⇧⌘U');
    expect(keyLabel('\\', false)).toBe('Ctrl \\');
  });
});
