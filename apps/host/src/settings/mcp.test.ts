import {
  type MeetingAlertSetting,
  type DisplaySettings,
} from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { registerSettingsTools } from './mcp.ts';
import { Settings } from './store.ts';

const initial: DisplaySettings = {
  theme: 'light',
  accent: 'orange',
  contrast: 'standard',
  textSize: 'standard',
  pageFont: { installed: 'Fira Sans' },
};
async function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'ariadne-settings-'));
  const publish = vi.fn();
  let minutes: MeetingAlertSetting = 5;
  const alerts = {
    alertSetting: () => ({ minutes }),
    setAlertSetting: (setting: { minutes: MeetingAlertSetting }) => {
      minutes = setting.minutes;
      return setting;
    },
  };
  const load = () => new Settings(folder, alerts, publish);
  const settings = load();
  const server = new McpServer({ name: 'test', version: '1' });
  registerSettingsTools(server, settings);
  const client = new Client({ name: 'test', version: '1' });
  onTestFinished(async () => {
    await client.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });
  return { settings, load, publish, call };
}

it('imports existing desktop choices once and publishes saved changes', async () => {
  const { settings, load, publish, call } = await setup();
  settings.get(initial);
  expect((await call('get_settings')).content).toEqual([
    { type: 'text', text: JSON.stringify({ ...initial, meetingAlert: 5 }) },
  ]);
  for (const [setting, value, was] of [
    ['theme', 'dark', 'light'],
    ['accent', 'rose', 'orange'],
    ['contrast', 'high', 'standard'],
    ['textSize', 'large', 'standard'],
    ['pageFont', 'mono', { installed: 'Fira Sans' }],
    ['meetingAlert', null, 5],
  ]) {
    const result = await call('change_setting', { setting, value });
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ setting, value, was }) },
    ]);
  }
  const display = {
    theme: 'dark',
    accent: 'rose',
    contrast: 'high',
    textSize: 'large',
    pageFont: 'mono',
  };
  expect(publish).toHaveBeenCalledTimes(5);
  expect(publish).toHaveBeenLastCalledWith(display);
  expect(load().get(initial)).toEqual({ ...display, meetingAlert: null });
});

it('rejects unknown, sensitive, mismatched and unsafe values without changes', async () => {
  const { settings, publish, call } = await setup();
  const before = settings.get();
  for (const setting of [
    'accounts',
    'signIn',
    'backups',
    'security',
    '__proto__',
    'theme',
    'textSize',
    'meetingAlert',
  ]) {
    expect(
      (await call('change_setting', { setting, value: 'blue' })).isError,
    ).toBe(true);
  }
  expect(
    (
      await call('change_setting', {
        setting: 'pageFont',
        value: { installed: 'bad";}' },
      })
    ).isError,
  ).toBe(true);
  expect(
    (
      await call('change_setting', {
        setting: 'accent',
        value: 'blue',
        backup: true,
      })
    ).isError,
  ).toBe(true);
  expect(settings.get()).toEqual(before);
  expect(publish).not.toHaveBeenCalled();
});
