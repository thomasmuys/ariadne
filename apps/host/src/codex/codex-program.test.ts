import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexCandidates, findCodex, nativeCodex } from './codex-program.ts';

describe('codexCandidates', () => {
  it('looks on PATH, then in npm’s package on Windows', () => {
    expect(
      codexCandidates({
        platform: 'win32',
        home: 'C:\\Users\\thomas',
        env: {
          Path: 'C:\\Tools;relative',
          APPDATA: 'C:\\Users\\thomas\\AppData\\Roaming',
        },
      }),
    ).toEqual([
      'C:\\Tools\\codex.exe',
      'C:\\Users\\thomas\\.local\\bin\\codex.exe',
      'C:\\Users\\thomas\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js',
    ]);
  });

  it('adds Homebrew’s folders a macOS app does not get on its PATH', () => {
    expect(
      codexCandidates({
        platform: 'darwin',
        home: '/Users/thomas',
        env: { PATH: '/usr/bin' },
      }),
    ).toEqual([
      '/usr/bin/codex',
      '/Users/thomas/.local/bin/codex',
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex',
    ]);
  });
});

describe('findCodex', () => {
  it('takes the first candidate that resolves to a program', async () => {
    const found = await findCodex({
      platform: 'linux',
      home: '/home/me',
      env: { PATH: '/usr/bin' },
      resolve: (candidate) =>
        Promise.resolve(
          candidate === '/usr/local/bin/codex' ? candidate : undefined,
        ),
    });
    expect(found).toBe('/usr/local/bin/codex');
  });
});

describe.skipIf(process.platform === 'win32')('nativeCodex', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-codex-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function program(path: string): string {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '#!/bin/sh\n');
    chmodSync(path, 0o755);
    return path;
  }

  it('finds the program npm installed next to the package’s script', async () => {
    const pkg = join(dir, 'node_modules', '@openai', 'codex');
    const script = program(join(pkg, 'bin', 'codex.js'));
    const platformPkg = join(dir, 'node_modules', '@openai', 'codex-linux-x64');
    mkdirSync(platformPkg, { recursive: true });
    writeFileSync(join(platformPkg, 'package.json'), '{"name":"x"}');
    const native = program(
      join(platformPkg, 'vendor', 'x86_64-unknown-linux-musl', 'bin', 'codex'),
    );
    expect(await nativeCodex(script, 'linux', 'x64')).toBe(native);
  });

  it('falls back to the package’s own vendor folder, and to nothing', async () => {
    const pkg = join(dir, 'codex');
    const script = program(join(pkg, 'bin', 'codex.js'));
    expect(await nativeCodex(script, 'linux', 'arm64')).toBeUndefined();
    const native = program(
      join(pkg, 'vendor', 'aarch64-unknown-linux-musl', 'bin', 'codex'),
    );
    expect(await nativeCodex(script, 'linux', 'arm64')).toBe(native);
    expect(await nativeCodex(script, 'linux', 'ia32')).toBeUndefined();
  });
});
