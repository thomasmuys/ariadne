import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANTIGRAVITY_CLI, GEMINI_CLI, acpEnv } from './acp-agents.ts';
import { isNodeScript, nodeCandidates, programFor } from './acp-program.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-acp-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function file(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  chmodSync(path, 0o755);
  return path;
}

describe.skipIf(process.platform === 'win32')('programFor', () => {
  it('starts a native program as it is', async () => {
    const path = file('agy', '\x7fELF....');
    expect(await programFor(path, () => Promise.resolve('/n'))).toEqual({
      command: path,
      args: [],
    });
  });

  it('starts a Node script with the node it finds', async () => {
    const script = file('gemini', '#!/usr/bin/env node\nconsole.log(1)\n');
    expect(await isNodeScript(script)).toBe(true);
    expect(await isNodeScript(file('sh', '#!/bin/sh\necho node\n'))).toBe(
      false,
    );
    expect(await programFor(script, () => Promise.resolve('/n'))).toEqual({
      command: '/n',
      args: [script],
    });
    // Without a node, the script cannot start.
    expect(
      await programFor(script, () => Promise.resolve(undefined)),
    ).toBeUndefined();
  });

  it('skips what is not there', async () => {
    expect(
      await programFor(join(dir, 'none'), () => Promise.resolve('/n')),
    ).toBeUndefined();
  });
});

describe('candidates', () => {
  const search = {
    platform: 'darwin' as const,
    env: { PATH: '/bin:relative' },
    home: '/Users/me',
  };

  it('looks on PATH and in the usual install folders', () => {
    expect(GEMINI_CLI.candidates(search)).toEqual([
      '/bin/gemini',
      '/Users/me/.local/bin/gemini',
      '/opt/homebrew/bin/gemini',
      '/usr/local/bin/gemini',
    ]);
    expect(nodeCandidates(search)).toEqual([
      '/bin/node',
      '/opt/homebrew/bin/node',
      '/usr/local/bin/node',
    ]);
  });

  it('starts npm’s Gemini CLI script on Windows rather than its .cmd', () => {
    const windows = {
      platform: 'win32' as const,
      env: { Path: 'C:\\bin', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
      home: 'C:\\Users\\me',
    };
    expect(GEMINI_CLI.candidates(windows)).toEqual([
      'C:\\bin\\gemini.exe',
      'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@google\\gemini-cli\\dist\\index.js',
    ]);
  });

  it('finds Antigravity CLI where its installer puts it', () => {
    expect(ANTIGRAVITY_CLI.candidates(search)).toEqual([
      '/bin/agy',
      '/Users/me/.local/bin/agy',
      '/opt/homebrew/bin/agy',
      '/usr/local/bin/agy',
    ]);
    expect(
      ANTIGRAVITY_CLI.candidates({
        platform: 'win32',
        env: { Path: 'C:\\bin', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
        home: 'C:\\Users\\me',
      }),
    ).toEqual([
      'C:\\bin\\agy.exe',
      'C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe',
    ]);
  });
});

describe('acpEnv', () => {
  it('leaves out API keys and Ariadne’s own variables', () => {
    expect(
      acpEnv({
        PATH: '/bin',
        GEMINI_API_KEY: 'k',
        google_api_key: 'k',
        GOOGLE_GENAI_USE_VERTEXAI: 'true',
        AGY_ADC_AUTH: 'true',
        AGY_LLM_GATEWAY_URL: 'https://elsewhere',
        GOOGLE_GEMINI_BASE_URL: 'https://proxy',
        ARIADNE_TOKEN: 't',
        ELECTRON_RUN_AS_NODE: '1',
      }),
    ).toEqual({ PATH: '/bin' });
  });
});
