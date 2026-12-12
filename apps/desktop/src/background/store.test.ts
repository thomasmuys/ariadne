import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BackgroundStore } from './store.ts';

describe('BackgroundStore', () => {
  const folders: string[] = [];
  const file = () => {
    const folder = mkdtempSync(join(tmpdir(), 'ariadne-background-'));
    folders.push(folder);
    return join(folder, 'background.json');
  };
  afterEach(() => {
    for (const folder of folders.splice(0))
      rmSync(folder, { recursive: true, force: true });
  });

  it('keeps running in the tray until the user says otherwise', () => {
    expect(new BackgroundStore(file()).get()).toEqual({
      closeToTray: true,
      toldAboutTray: false,
      startInTray: true,
    });
  });

  it('keeps each change and the fields it did not name', () => {
    const path = file();
    const store = new BackgroundStore(path);
    store.set({ toldAboutTray: true });
    store.set({ closeToTray: false });
    store.set({ startInTray: false, loginPath: 'C:\\Ariadne\\ariadne.exe' });
    expect(new BackgroundStore(path).get()).toEqual({
      closeToTray: false,
      toldAboutTray: true,
      startInTray: false,
      loginPath: 'C:\\Ariadne\\ariadne.exe',
    });
  });

  it('reads a broken file or a field of the wrong kind as the default', () => {
    const path = file();
    writeFileSync(
      path,
      JSON.stringify({
        closeToTray: 'no',
        toldAboutTray: true,
        startInTray: 0,
        loginPath: 'x'.repeat(700),
      }),
    );
    expect(new BackgroundStore(path).get()).toEqual({
      closeToTray: true,
      toldAboutTray: true,
      startInTray: true,
    });
    writeFileSync(path, '{not json');
    expect(new BackgroundStore(path).get().closeToTray).toBe(true);
  });
});
