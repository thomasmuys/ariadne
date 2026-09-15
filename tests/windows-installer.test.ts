import { expect, it, vi } from 'vitest';
import {
  handleSquirrelEvent,
  squirrelAction,
} from '../src/desktop/squirrel-events.ts';
import { basename, dirname, resolve } from 'node:path';

const execute = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: execute }));

it('handles every Squirrel lifecycle event before ordinary startup', () => {
  for (const [event, action] of [
    ['install', 'create'],
    ['updated', 'create'],
    ['uninstall', 'remove'],
    ['obsolete', 'quit'],
  ] as const) {
    expect(
      squirrelAction('win32', [
        'app.exe',
        `--squirrel-${event}`,
        '1.0.0',
        '--ariadne-native-probe',
      ]),
    ).toBe(action);
  }
  expect(squirrelAction('linux', ['app', '--squirrel-install'])).toBeNull();
  expect(squirrelAction('win32', ['app', '--squirrel-firstrun'])).toBeNull();
  expect(
    squirrelAction('win32', ['app', '--ariadne-native-probe', 'create']),
  ).toBeNull();
});

it('completes shortcut operations through the adjacent updater and propagates failure', () => {
  const executable = resolve('owned installation/app-0.0.1/Ariadne.exe');
  const exit = vi.fn();
  execute.mockImplementation(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      done: (error: Error | null) => void,
    ) => {
      done(null);
    },
  );
  handleSquirrelEvent('create', executable, exit);
  expect(execute).toHaveBeenLastCalledWith(
    resolve(dirname(executable), '..', 'Update.exe'),
    ['--createShortcut', basename(executable)],
    { windowsHide: true, timeout: 15_000 },
    expect.any(Function),
  );
  expect(exit).toHaveBeenLastCalledWith(0);
  const errorLog = vi
    .spyOn(console, 'error')
    .mockImplementation(() => undefined);
  execute.mockImplementation(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      done: (error: Error | null) => void,
    ) => {
      done(new Error('Updater failed'));
    },
  );
  handleSquirrelEvent('remove', executable, exit);
  expect(exit).toHaveBeenLastCalledWith(1);
  expect(errorLog).toHaveBeenCalled();
  errorLog.mockRestore();
  execute.mockClear();
  handleSquirrelEvent('quit', executable, exit);
  expect(execute).not.toHaveBeenCalled();
  expect(exit).toHaveBeenLastCalledWith(0);
});

it('loads the actual Forge config with a narrow package allowlist and native rebuild disabled', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const config: unknown = require('../forge.config.cjs');
  expect(config).toMatchObject({
    rebuildConfig: { onlyModules: [] },
    packagerConfig: {
      name: 'AriadneDevelopment',
      asar: { unpack: '**/*.node' },
    },
    makers: [
      {
        name: '@electron-forge/maker-squirrel',
        config: { name: 'AriadneDevelopment', noMsi: true },
      },
    ],
  });
  if (!config || typeof config !== 'object' || !('packagerConfig' in config))
    throw new Error('Missing packager config');
  const packager = config.packagerConfig;
  if (
    !packager ||
    typeof packager !== 'object' ||
    !('ignore' in packager) ||
    typeof packager.ignore !== 'function'
  )
    throw new Error('Missing package filter');
  const ignore = packager.ignore as (path: string) => boolean;
  for (const path of [
    '',
    '/package.json',
    '/dist/desktop/main.cjs',
    '/dist/preload/index.cjs',
    '/dist/renderer/index.html',
    '/fixtures/native-sqlite/baseline/meta/_journal.json',
    '/node_modules/better-sqlite3/prebuilds/win32-x64.node',
    '/node_modules/drizzle-orm/index.cjs',
    '/node_modules/node-addon-api/index.js',
  ])
    expect(ignore(path), path).toBe(false);
  for (const path of [
    '/src/desktop/main.ts',
    '/.git/config',
    '/.codex/state',
    '/.quality-tmp/evidence',
    '/out/old.exe',
    '/private.txt',
    '/fixtures/private.sqlite',
    '/node_modules/electron/index.js',
    '/node_modules/react/index.js',
    '/node_modules/better-sqlite3-other/index.js',
  ])
    expect(ignore(path), path).toBe(true);
});
