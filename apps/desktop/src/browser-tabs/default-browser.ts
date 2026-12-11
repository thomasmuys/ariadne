import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { app, shell } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import {
  DEFAULT_BROWSER_CHANNEL,
  MAKE_DEFAULT_BROWSER_CHANNEL,
  type DefaultBrowserState,
  type MakeDefaultResult,
} from './default-browser-channels.ts';

/**
 * The names the Windows installer registers (`installer/installer.nsh`):
 * Ariadne's entry in RegisteredApplications and the class its http and
 * https links go to.
 */
export const REGISTERED_NAME = 'Ariadne';
export const URL_PROG_ID = 'AriadneURL';

/** Windows' Default apps page, opened on Ariadne's own entry. */
export const DEFAULT_APPS_PAGE = `ms-settings:defaultapps?registeredAppUser=${REGISTERED_NAME}`;

const URL_CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';

/** Runs `reg.exe` with `args`; resolves to its output, or undefined when it failed. */
export type RunReg = (args: string[]) => Promise<string | undefined>;

/**
 * The value of `name` under each key in `reg query` output, by key path.
 * `/s` lists every subkey's values under a header line naming the key.
 */
export function regValues(output: string, name: string): Map<string, string> {
  const values = new Map<string, string>();
  let key = '';
  for (const line of output.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) {
      key = line.trim();
      continue;
    }
    const [field, type, ...rest] = line.trim().split(/\s{2,}|\t/);
    if (
      field?.toLowerCase() === name.toLowerCase() &&
      type?.startsWith('REG_')
    ) {
      values.set(key, rest.join(' ').trim());
    }
  }
  return values;
}

/**
 * Whether Ariadne is Windows' default browser. Only the user can choose it
 * (in Settings › Default apps), and Windows keeps the choice per link kind
 * under UserChoice; Windows 11 now also keeps it under UserChoiceLatest,
 * which wins where present. Both are read with `/s`, so a ProgId one level
 * further down is found too. Ariadne counts as the default when https
 * links go to it. Without its installer's registration it cannot be chosen
 * at all (`pnpm dev`, an unpacked build).
 */
export async function windowsDefaultBrowser(
  reg: RunReg,
): Promise<DefaultBrowserState> {
  const registered = await reg([
    'query',
    'HKCU\\Software\\RegisteredApplications',
    '/v',
    REGISTERED_NAME,
  ]);
  if (registered === undefined) return 'unregistered';
  const output = await reg(['query', URL_CHOICE, '/s', '/v', 'ProgId']);
  const choices = [...regValues(output ?? '', 'ProgId')];
  const latest = choices.find(([key]) => /\\UserChoiceLatest(\\|$)/i.test(key));
  const plain = choices.find(([key]) => /\\UserChoice$/i.test(key));
  const progId = (latest ?? plain)?.[1];
  return progId === URL_PROG_ID ? 'default' : 'other';
}

/** Longest `reg query` answer read: a few values. */
const MAX_REG_OUTPUT = 64 * 1024;

const runReg: RunReg = (args) =>
  new Promise((resolve) => {
    const reg = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'reg.exe',
    );
    execFile(
      reg,
      args,
      { windowsHide: true, timeout: 5000, maxBuffer: MAX_REG_OUTPUT },
      (error, stdout) => resolve(error ? undefined : stdout),
    );
  });

/** Whether Ariadne is the default browser on this computer. */
export async function defaultBrowserState(): Promise<DefaultBrowserState> {
  if (process.platform === 'win32') return windowsDefaultBrowser(runReg);
  if (process.platform === 'darwin') {
    return app.isDefaultProtocolClient('https') ? 'default' : 'other';
  }
  return 'unsupported';
}

/**
 * Starts making Ariadne the default browser. Windows lets only the user
 * choose: this opens its Default apps page on Ariadne's entry, where one
 * click sets it. macOS asks the user itself.
 */
async function makeDefaultBrowser(): Promise<MakeDefaultResult> {
  if (process.platform === 'win32') {
    await shell.openExternal(DEFAULT_APPS_PAGE);
    return 'settings-opened';
  }
  if (process.platform === 'darwin') {
    app.setAsDefaultProtocolClient('http');
    app.setAsDefaultProtocolClient('https');
    return 'asked';
  }
  throw new Error('Ariadne can’t be made the default browser on this system');
}

/** Settings › Browser's default browser line and its Make default button. */
export function handleDefaultBrowser(windows: AppWindows): void {
  windows.handle(DEFAULT_BROWSER_CHANNEL, () => defaultBrowserState());
  windows.handle(MAKE_DEFAULT_BROWSER_CHANNEL, () => makeDefaultBrowser());
}
