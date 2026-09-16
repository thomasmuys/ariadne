import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  configurePersonalData,
  preparePersonalData,
} from '../src/desktop/personal-data.ts';

const fixtures: string[] = [];
function fixture(): string {
  const path = mkdtempSync(join(tmpdir(), 'ariadne-personal-data-'));
  fixtures.push(path);
  return path;
}
afterEach(() => {
  for (const path of fixtures.splice(0))
    rmSync(path, { recursive: true, force: true });
});

function application(appData: string, override?: string) {
  return {
    getPath: vi.fn(() => appData),
    setPath: vi.fn(),
    setAppLogsPath: vi.fn(),
    commandLine: {
      hasSwitch: vi.fn(() => override !== undefined),
      getSwitchValue: vi.fn(() => override ?? ''),
    },
  };
}

it('uses a stable per-user identity across checkouts and installed versions', () => {
  const directory = fixture();
  const appData = join(directory, 'user', 'AppData', 'Roaming');
  const firstApp = application(appData);
  const first = configurePersonalData(firstApp, [
    join(directory, 'checkout-a'),
  ]);
  const nextApp = application(appData);
  const next = configurePersonalData(nextApp, [
    join(directory, 'install', 'app-0.0.2'),
  ]);
  expect(first).toEqual(next);
  expect(first.root).toBe(join(appData, 'Ariadne'));
  expect(readdirSync(first.root).sort()).toEqual([
    'cache',
    'credentials',
    'database',
    'logs',
    'resources',
  ]);
  expect(readdirSync(first.database)).toEqual([]);
  expect(readdirSync(first.resources)).toEqual([]);
  expect(readdirSync(first.credentials)).toEqual([]);
  expect(firstApp.setPath.mock.calls).toEqual([
    ['userData', first.root],
    ['sessionData', first.session],
    ['crashDumps', first.crashes],
  ]);
  expect(firstApp.setAppLogsPath).toHaveBeenCalledWith(first.logs);
});

it('preserves synthetic content and credentials on restart and cache recreation', () => {
  const root = join(fixture(), 'profile');
  const initial = preparePersonalData(root, []);
  const retained = [
    join(initial.database, 'synthetic.sqlite'),
    join(initial.resources, 'synthetic-original'),
    join(initial.credentials, 'synthetic-token'),
  ];
  for (const path of retained)
    writeFileSync(path, 'synthetic retained bytes', { flag: 'wx' });
  rmSync(initial.cache, { recursive: true });
  expect(preparePersonalData(root, [])).toEqual(initial);
  for (const path of retained)
    expect(readFileSync(path, 'utf8')).toBe('synthetic retained bytes');
  expect(readdirSync(initial.session)).toEqual([]);
});

it('honors an explicit absolute external profile without touching the default', () => {
  const directory = fixture();
  const app = application(
    join(directory, 'default'),
    join(directory, 'isolated-profile'),
  );
  const paths = configurePersonalData(app, [join(directory, 'checkout')]);
  expect(paths.root).toBe(join(directory, 'isolated-profile'));
  expect(app.getPath).not.toHaveBeenCalled();
  expect(readdirSync(directory)).toEqual(['isolated-profile']);
});

it('keeps separate users independent even when they run the same application', () => {
  const directory = fixture();
  const installed = join(directory, 'installed');
  const first = configurePersonalData(application(join(directory, 'user-a')), [
    installed,
  ]);
  const second = configurePersonalData(application(join(directory, 'user-b')), [
    installed,
  ]);
  writeFileSync(join(first.database, 'synthetic'), 'only user a');
  expect(readdirSync(second.database)).toEqual([]);
  expect(first.root).not.toBe(second.root);
});

it.each(['', 'relative-profile'])(
  'refuses invalid override %j without fallback',
  (override) => {
    const directory = fixture();
    const app = application(directory, override);
    expect(() => configurePersonalData(app, [])).toThrow('must be absolute');
    expect(app.setPath).not.toHaveBeenCalled();
    expect(readdirSync(directory)).toEqual([]);
  },
);

it('rejects checkout and installation destinations, including a new child below an alias', () => {
  const directory = fixture();
  const checkout = join(directory, 'checkout');
  const installed = join(directory, 'installed');
  mkdirSync(checkout);
  mkdirSync(installed);
  const alias = join(directory, 'alias');
  symlinkSync(
    checkout,
    alias,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  for (const root of [
    checkout,
    join(checkout, 'data'),
    join(installed, 'data'),
    join(alias, 'new', 'data'),
  ]) {
    expect(() => preparePersonalData(root, [checkout, installed])).toThrow(
      'outside application directories',
    );
  }
  expect(readdirSync(checkout)).toEqual([]);
  expect(readdirSync(installed)).toEqual([]);
  expect(
    preparePersonalData(join(directory, 'checkout-neighbor'), [checkout]).root,
  ).toBe(join(directory, 'checkout-neighbor'));
});

it('rejects category aliases so cache and durable originals cannot share storage', () => {
  const root = fixture();
  const resources = join(root, 'resources');
  mkdirSync(resources);
  writeFileSync(join(resources, 'original'), 'synthetic retained bytes');
  symlinkSync(
    resources,
    join(root, 'cache'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  expect(() => preparePersonalData(root, [])).toThrow('separate directories');
  expect(readFileSync(join(resources, 'original'), 'utf8')).toBe(
    'synthetic retained bytes',
  );
  expect(readdirSync(root).sort()).toEqual(['cache', 'resources']);
});

it('fails for a file occupying a directory without replacing it or selecting a fallback', () => {
  const root = fixture();
  writeFileSync(join(root, 'database'), 'synthetic retained bytes');
  const app = application(root, root);
  expect(() => configurePersonalData(app, [])).toThrow();
  expect(app.setPath).not.toHaveBeenCalled();
  expect(readFileSync(join(root, 'database'), 'utf8')).toBe(
    'synthetic retained bytes',
  );
  expect(readdirSync(root)).toEqual(['database']);
});
