import { GeneralSettings, SettingChange } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { failure, text } from '../mcp-answer.ts';
import type { Settings } from './store.ts';

export function registerSettingsTools(server: McpServer, settings: Settings) {
  server.registerTool(
    'get_settings',
    {
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'Read appearance and meeting notification preferences.',
      inputSchema: z.strictObject({}),
    },
    () => text(JSON.stringify(settings.get())),
  );
  // MCP needs an object at the root. Check the pairing with the RPC contract.
  server.registerTool(
    'change_setting',
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
        'Change one preference when asked. theme: system/light/dark, accent: monochrome/indigo/blue/violet/orange/rose, contrast: standard/high, textSize: small/standard/large, pageFont: sans/serif/mono or {installed: family name}, meetingAlert: 1/5/10/15 minutes or null for off.',
      inputSchema: z.strictObject({
        setting: GeneralSettings.keyof(),
        value: z.union([
          z.string().max(100),
          GeneralSettings.shape.pageFont,
          GeneralSettings.shape.meetingAlert,
        ]),
      }),
    },
    (args) => {
      const change = SettingChange.safeParse(args);
      if (!change.success)
        return failure('Choose a valid value for ' + args.setting + '.');
      const { setting } = change.data;
      const was = settings.get()[setting];
      const value = settings.change(change.data)[setting];
      return text(JSON.stringify({ setting, value, was }));
    },
  );
}
