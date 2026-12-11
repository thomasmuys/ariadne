import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  installQuestion,
  mayCallStore,
  isStoreFolder,
  newestVersionFolder,
  storeFolderOf,
} from './web-store.ts';

const ID = 'nngceckbapebfimnlniiiahkandclblb';
const ROOT = join('/data', 'browser-store-extensions');

describe('newestVersionFolder', () => {
  it('picks the newest version by number, skipping other folders', () => {
    expect(
      newestVersionFolder([
        '2025.9.1_0',
        '2025.11.0_0',
        'a1b2c3d4-download',
        '2025.10.9_0',
        'nonsense_0',
      ]),
    ).toBe('2025.11.0_0');
    expect(newestVersionFolder(['1.2_0', '1.10_0'])).toBe('1.10_0');
    expect(newestVersionFolder(['partial'])).toBeUndefined();
    expect(newestVersionFolder([])).toBeUndefined();
  });
});

describe('storeFolderOf', () => {
  const profileRoot = join(ROOT, 'personal');
  it('names the extension’s folder for a version in the profile’s store folder', () => {
    expect(
      storeFolderOf(join(profileRoot, ID, '2025.11.0_0'), profileRoot),
    ).toBe(join(profileRoot, ID));
  });

  it('is undefined for folders the user added or another profile’s', () => {
    for (const path of [
      join('/home/me/bitwarden'),
      join(ROOT, 'p-work', ID, '1.0_0'),
      join(profileRoot, ID),
      join(profileRoot, ID, 'not-a-version'),
      join(profileRoot, ID, '1.0_0', 'deeper'),
      join(profileRoot, '..', 'p-work', ID, '1.0_0'),
    ]) {
      expect(storeFolderOf(path, profileRoot)).toBeUndefined();
    }
  });
});

describe('isStoreFolder', () => {
  it('lets only an extension’s folder in a profile’s store folder be deleted', () => {
    expect(isStoreFolder(join(ROOT, 'personal', ID), ROOT)).toBe(true);
    for (const folder of [
      ROOT,
      join(ROOT, 'personal'),
      join(ROOT, 'personal', ID, '1.0_0'),
      join(ROOT, 'personal', 'not-an-id'),
      join(ROOT, '..', 'personal', ID),
      join('/home/me', ID),
    ]) {
      expect(isStoreFolder(folder, ROOT)).toBe(false);
    }
  });
});

describe('installQuestion', () => {
  it('names the extension and profile, and says when it reaches every site', () => {
    expect(
      installQuestion('Bitwarden\nPassword Manager', 'Personal', {
        host_permissions: ['<all_urls>'],
      }),
    ).toEqual({
      message: 'Add “Bitwarden Password Manager” to Personal?',
      detail:
        'It can read and change what you see on every site you visit in this profile. It updates by itself from the Chrome Web Store. Turn it off or remove it in Settings › Browser › Extensions.',
    });
    expect(
      installQuestion('Reader', 'Work', {
        content_scripts: [{ matches: ['*://*/*'] }],
      }).detail,
    ).toContain('every site');
    expect(installQuestion('', 'Work', { permissions: 'storage' })).toEqual({
      message: 'Add “this extension” to Work?',
      detail:
        'It runs in this profile’s tabs. It updates by itself from the Chrome Web Store. Turn it off or remove it in Settings › Browser › Extensions.',
    });
  });
});

describe('mayCallStore', () => {
  it('answers only the store’s own origin, and lets only the user’s tabs change extensions', () => {
    const store = 'https://chromewebstore.google.com';
    expect(
      mayCallStore('chromeWebstore.getExtensionStatus', store, false),
    ).toBe(true);
    expect(mayCallStore('chromeWebstore.beginInstall', store, true)).toBe(true);
    for (const channel of [
      'chromeWebstore.beginInstall',
      'chrome.management.uninstall',
      'chrome.management.setEnabled',
    ]) {
      expect(mayCallStore(channel, store, false)).toBe(false);
    }
    for (const origin of [
      'https://chromewebstore.google.com.example',
      'http://chromewebstore.google.com',
      'https://example.com',
      undefined,
    ]) {
      expect(mayCallStore('chrome.management.getAll', origin, true)).toBe(
        false,
      );
    }
  });
});
