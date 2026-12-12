import { describe, expect, it } from 'vitest';
import {
  LOGIN_ITEM_NAME,
  LoginItem,
  type LoginEntry,
  type LoginSystem,
} from './login-item.ts';

const PROGRAM =
  'C:\\Users\\T\\AppData\\Local\\Programs\\@ariadnedesktop\\ariadne.exe';
const OLD = 'D:\\Apps\\Ariadne\\ariadne.exe';

/** A Run key holding at most Ariadne's entry and one of another app. */
function runKey(start?: Omit<LoginEntry, 'name'>) {
  let entry: LoginEntry | undefined = start && {
    ...start,
    name: LOGIN_ITEM_NAME,
  };
  const other: LoginEntry = {
    name: 'Other',
    path: PROGRAM,
    args: [],
    enabled: true,
  };
  const writes: unknown[] = [];
  const system: LoginSystem = {
    entries: (path) =>
      [other, ...(entry ? [entry] : [])].filter(
        (item) => item.path.toLowerCase() === path.toLowerCase(),
      ),
    write: (next) => {
      writes.push(next);
      entry = { ...next, name: LOGIN_ITEM_NAME };
    },
    remove: () => {
      entry = undefined;
    },
  };
  let known: string | undefined;
  const item = new LoginItem({
    system,
    program: PROGRAM,
    known: () => known,
    remember: (program) => {
      known = program;
    },
  });
  return {
    item,
    writes,
    entry: () => entry,
    know: (path: string) => {
      known = path;
    },
    known: () => known,
  };
}

describe('LoginItem', () => {
  it('is off without an entry of its own, whatever else starts the program', () => {
    expect(runKey().item.state()).toEqual({
      on: false,
      turnedOffInWindows: false,
    });
  });

  it('writes an entry that starts in the tray, and removes it', () => {
    const key = runKey();
    key.item.set(true, true);
    expect(key.entry()).toMatchObject({
      path: PROGRAM,
      args: ['--background'],
      enabled: true,
    });
    expect(key.known()).toBe(PROGRAM);
    expect(key.item.state()).toEqual({ on: true, turnedOffInWindows: false });
    key.item.set(true, false);
    expect(key.entry()?.args).toEqual([]);
    key.item.set(false, true);
    expect(key.entry()).toBeUndefined();
    expect(key.item.state().on).toBe(false);
  });

  it('says when Startup apps turned it off, and keeps it off', () => {
    const key = runKey({
      path: PROGRAM,
      args: ['--background'],
      enabled: false,
    });
    expect(key.item.state()).toEqual({ on: true, turnedOffInWindows: true });
    // Start in the tray switched off: rewritten, still off in Windows.
    key.item.set(true, false);
    expect(key.entry()).toMatchObject({ args: [], enabled: false });
    key.item.repair(true);
    expect(key.entry()).toMatchObject({
      args: ['--background'],
      enabled: false,
    });
  });

  it('points an entry for a copy elsewhere at this one', () => {
    const key = runKey({ path: OLD, args: ['--background'], enabled: true });
    expect(key.item.state().on).toBe(false);
    key.know(OLD);
    expect(key.item.state().on).toBe(true);
    key.item.repair(true);
    expect(key.entry()).toMatchObject({
      path: PROGRAM,
      args: ['--background'],
      enabled: true,
    });
    expect(key.known()).toBe(PROGRAM);
  });

  it('leaves an entry alone that already starts this copy as asked', () => {
    const key = runKey({
      path: PROGRAM.toUpperCase(),
      args: ['--background'],
      enabled: true,
    });
    key.item.repair(true);
    expect(key.writes).toEqual([]);
    // Nothing to repair without an entry: Ariadne never adds one by itself.
    const none = runKey();
    none.item.repair(true);
    expect(none.entry()).toBeUndefined();
  });
});
