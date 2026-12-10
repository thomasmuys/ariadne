import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanUpAfterUpdate,
  removeUpdaterLeftovers,
  updaterCacheDirName,
  windowsPendingDir,
} from './update-cleanup.ts';
import {
  isGitHubToken,
  UpdateTokenStore,
  type SecretBox,
} from './update-token.ts';

const TOKEN = `github_pat_${'A1b2_'.repeat(16)}`;

/** Reversible stand-in for safeStorage. */
const box: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain, 'utf8').reverse(),
  decryptString: (data) => Buffer.from(data).reverse().toString('utf8'),
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-update-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('UpdateTokenStore', () => {
  it('stores the token encrypted and reads it back', () => {
    const file = join(dir, 'nested', 'update-token');
    const store = new UpdateTokenStore(file, box);
    expect(store.get()).toBeUndefined();
    store.set(TOKEN);
    expect(readFileSync(file, 'utf8')).not.toContain('github_pat_');
    expect(store.get()).toBe(TOKEN);
    store.set(null);
    expect(store.has()).toBe(false);
  });

  it('refuses what is not a token, and plain-text storage', () => {
    const store = new UpdateTokenStore(join(dir, 't'), box);
    expect(() => store.set('hunter2')).toThrow();
    const plain = new UpdateTokenStore(join(dir, 't'), {
      ...box,
      isEncryptionAvailable: () => false,
    });
    expect(() => plain.set(TOKEN)).toThrow(/securely/);
    expect(existsSync(join(dir, 't'))).toBe(false);
  });

  it('knows GitHub token shapes', () => {
    expect(isGitHubToken(TOKEN)).toBe(true);
    expect(isGitHubToken(`ghp_${'a'.repeat(36)}`)).toBe(true);
    expect(isGitHubToken(`ghp_${'a'.repeat(36)}\nx`)).toBe(false);
    expect(isGitHubToken(42)).toBe(false);
  });
});

describe('cleanUpAfterUpdate', () => {
  it('removes the downloaded installer on the first launch of a new version', () => {
    const versionFile = join(dir, 'last-version');
    const pendingDir = join(dir, 'ariadne-updater', 'pending');
    const pending = () => {
      mkdirSync(pendingDir, { recursive: true });
      writeFileSync(join(pendingDir, 'Ariadne-Setup.exe'), 'x');
    };
    const clean = (version: string) =>
      cleanUpAfterUpdate({ version, versionFile, pendingDir });
    pending();
    // First run ever: nothing was updated.
    expect(clean('0.1.89')).toBe(false);
    expect(existsSync(pendingDir)).toBe(true);
    expect(clean('0.1.92')).toBe(true);
    expect(existsSync(pendingDir)).toBe(false);
    pending();
    // Same version again: keep a download that is still waiting.
    expect(clean('0.1.92')).toBe(false);
    expect(existsSync(pendingDir)).toBe(true);
  });

  it('reads the cache folder name from app-update.yml', () => {
    expect(
      updaterCacheDirName(
        'owner: thomasmuys\nupdaterCacheDirName: ariadne-desktop-updater\n',
      ),
    ).toBe('ariadne-desktop-updater');
    // What electron-builder writes for the `@ariadne/desktop` package.
    expect(
      updaterCacheDirName(
        "provider: github\nowner: thomasmuys\nrepo: ariadne\nupdaterCacheDirName: '@ariadnedesktop-updater'\n",
      ),
    ).toBe('@ariadnedesktop-updater');
    expect(updaterCacheDirName('updaterCacheDirName: @a/../x')).toBeUndefined();
    // Windows drops trailing dots: '...' would be the parent folder.
    expect(updaterCacheDirName("updaterCacheDirName: '...'")).toBeUndefined();
    expect(updaterCacheDirName("updaterCacheDirName: '@...'")).toBeUndefined();
    expect(updaterCacheDirName('updaterCacheDirName: ../x')).toBeUndefined();
    expect(updaterCacheDirName('updaterCacheDirName: ..')).toBeUndefined();
    expect(windowsPendingDir('a', { LOCALAPPDATA: '/l' }, '/h')).toBe(
      join('/l', 'a', 'pending'),
    );
    expect(windowsPendingDir('a', {}, '/h')).toBe(
      join('/h', 'AppData', 'Local', 'a', 'pending'),
    );
  });
});

describe('removeUpdaterLeftovers', () => {
  it('removes the stored installer and cut-off downloads, and keeps a finished one', () => {
    const updaterDir = join(dir, '@ariadnedesktop-updater');
    const pending = join(updaterDir, 'pending');
    mkdirSync(pending, { recursive: true });
    for (const file of [
      join(updaterDir, 'installer.exe'),
      join(updaterDir, 'current.blockmap'),
      join(pending, 'temp-Ariadne-Setup-0.1.120.exe'),
      join(pending, '0-temp-Ariadne-Setup-0.1.120.exe'),
      join(pending, 'Ariadne-Setup-0.1.121.exe'),
      join(pending, 'update-info.json'),
    ]) {
      writeFileSync(file, 'x');
    }
    removeUpdaterLeftovers(updaterDir);
    expect(readdirSync(updaterDir)).toEqual(['pending']);
    expect(readdirSync(pending).sort()).toEqual([
      'Ariadne-Setup-0.1.121.exe',
      'update-info.json',
    ]);
  });

  it('does nothing when the folder is missing', () => {
    expect(() => removeUpdaterLeftovers(join(dir, 'none'))).not.toThrow();
  });
});
