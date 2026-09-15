import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const gitSource =
  'git+https://github.com/electron/node-gyp.git#06b29aafb7708acef8b3669835c8a7857ebc92d2';
const repository = fileURLToPath(new URL('..', import.meta.url));

it('allows only the reviewed immutable Git dependency at the root and in the lock', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(join(repository, 'package.json'), 'utf8'),
  );
  expect(manifest).toHaveProperty(
    ['devDependencies', '@electron/node-gyp'],
    gitSource,
  );
  const lock: unknown = JSON.parse(
    readFileSync(join(repository, 'package-lock.json'), 'utf8'),
  );
  if (
    !lock ||
    typeof lock !== 'object' ||
    !('packages' in lock) ||
    !lock.packages ||
    typeof lock.packages !== 'object'
  )
    throw new Error('Invalid dependency lock');
  const packages = lock.packages as Record<string, unknown>;
  const gitPackages = Object.entries(packages).filter(
    ([, entry]: [string, unknown]) =>
      entry &&
      typeof entry === 'object' &&
      'resolved' in entry &&
      typeof entry.resolved === 'string' &&
      entry.resolved.startsWith('git'),
  );
  expect(gitPackages).toHaveLength(1);
  expect(gitPackages[0]).toEqual([
    'node_modules/@electron/node-gyp',
    expect.objectContaining({ resolved: gitSource }),
  ]);
  expect(
    readFileSync(join(repository, '.npmrc'), 'utf8').trim().split(/\r?\n/),
  ).toEqual(['ignore-scripts=true', 'save-exact=true', 'allow-git=root']);
});

it('npm12 refuses a locked non-root Git dependency even with its package already cached', async () => {
  const npm = process.env.npm_execpath;
  if (!npm)
    throw new Error(
      'Run this dependency-policy check through pinned npm run test or quality',
    );
  expect(
    execFileSync(process.execPath, [npm, '--version'], {
      encoding: 'utf8',
      timeout: 10_000,
    }).trim(),
  ).toBe('12.0.2');
  const fixture = mkdtempSync(join(tmpdir(), 'ariadne-git-denial-'));
  if (
    !resolve(fixture).startsWith(resolve(tmpdir()) + sep) ||
    dirname(fixture) !== resolve(tmpdir())
  )
    throw new Error('Unexpected temporary fixture path');
  let passed = false;
  try {
    // Reuse the caller's cache, including the Git package fetched by the preceding clean npm ci.
    const cache =
      process.env.npm_config_cache ??
      execFileSync(process.execPath, [npm, 'config', 'get', 'cache'], {
        cwd: repository,
        encoding: 'utf8',
        timeout: 10_000,
      }).trim();
    // Exact pinned npm implementation dependency; this queries one index entry, not the entire machine cache.
    const cacheApi = createRequire(npm)('cacache') as {
      readonly get: {
        readonly info: (
          path: string,
          key: string,
        ) => Promise<{
          readonly key: string;
          readonly integrity: string;
          readonly path: string;
          readonly size: number;
          readonly time: number;
        } | null>;
      };
    };
    const cacheKey =
      'pacote:tarball:github:electron/node-gyp#06b29aafb7708acef8b3669835c8a7857ebc92d2';
    const cacheEntry = await cacheApi.get.info(
      join(cache, '_cacache'),
      cacheKey,
    );
    expect(cacheEntry).not.toBeNull();
    mkdirSync(join(fixture, 'carrier'));
    writeFileSync(
      join(fixture, '.npmrc'),
      'ignore-scripts=true\nallow-git=root\n',
    );
    writeFileSync(
      join(fixture, 'package.json'),
      JSON.stringify({
        name: 'git-denial-fixture',
        version: '1.0.0',
        dependencies: { carrier: 'file:carrier' },
      }),
    );
    writeFileSync(
      join(fixture, 'carrier/package.json'),
      JSON.stringify({
        name: 'carrier',
        version: '1.0.0',
        dependencies: { '@electron/node-gyp': gitSource },
      }),
    );
    writeFileSync(
      join(fixture, 'package-lock.json'),
      JSON.stringify({
        name: 'git-denial-fixture',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': {
            name: 'git-denial-fixture',
            version: '1.0.0',
            dependencies: { carrier: 'file:carrier' },
          },
          carrier: {
            name: 'carrier',
            version: '1.0.0',
            dependencies: { '@electron/node-gyp': gitSource },
          },
          'node_modules/carrier': { resolved: 'carrier', link: true },
          'node_modules/@electron/node-gyp': {
            name: '@electron/node-gyp',
            version: '10.2.0-electron.1',
            resolved: gitSource,
          },
        },
      }),
    );
    // Keep diagnostics with this synthetic fixture outside Git. Isolated npm logs
    // avoid collecting unrelated cache logs or the caller's environment/config.
    const logs = join(fixture, 'npm-logs');
    mkdirSync(logs);
    const args = [
      npm,
      'ci',
      '--ignore-scripts',
      '--offline',
      '--no-audit',
      '--no-fund',
    ];
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const result = spawnSync(process.execPath, args, {
      cwd: fixture,
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        npm_config_allow_git: 'root',
        npm_config_logs_dir: logs,
        npm_config_timing: 'true',
      },
    });
    const elapsedMs = performance.now() - started;
    const processError = result.error;
    writeFileSync(
      join(fixture, 'subprocess-result.json'),
      JSON.stringify(
        {
          executable: process.execPath,
          args,
          cwd: fixture,
          startedAt,
          endedAt: new Date().toISOString(),
          elapsedMs,
          timeoutMs: 15_000,
          cache,
          cacheKey,
          cacheEntry: cacheEntry && {
            key: cacheEntry.key,
            integrity: cacheEntry.integrity,
            path: cacheEntry.path,
            size: cacheEntry.size,
            time: cacheEntry.time,
          },
          overrides: { allowGit: 'root', logs, timing: true },
          pid: result.pid,
          status: result.status,
          signal: result.signal,
          error: processError
            ? Object.fromEntries(
                Object.getOwnPropertyNames(processError).map((key) => [
                  key,
                  Reflect.get(processError, key) as unknown,
                ]),
              )
            : null,
          stdout: result.stdout,
          stderr: result.stderr,
          output: result.output,
        },
        null,
        2,
      ),
    );
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('EALLOWGIT');
    expect(result.stderr).toContain(gitSource);
    passed = true;
  } finally {
    if (passed) rmSync(fixture, { recursive: true, force: true });
    else
      console.error(
        `Dependency-policy failure evidence retained at ${fixture}`,
      );
  }
}, 30_000);
