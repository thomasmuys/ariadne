import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ANTIGRAVITY, fakeAcp, says } from '../runs/acp-stand-in.ts';
import { checkAcpReply } from './acp-reply-check.ts';

let home: string | undefined;

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
});

describe('the check of the assistant through an ACP agent', () => {
  it('asks once, undoes what the reply changed and reports every line', async () => {
    // Antigravity keeps its Google login in the keychain: an empty home signs in.
    home = mkdtempSync(join(tmpdir(), 'ariadne-check-home-'));
    const agent = fakeAcp(async (text, tools) => {
      expect(text).toContain('Hello from Antigravity CLI');
      const [server] = agent.sent('session/new')[0]!.params['mcpServers'] as {
        url: string;
        headers: { name: string; value: string }[];
      }[];
      const client = new Client({ name: 'agy', version: '1' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(server!.url), {
          requestInit: {
            headers: { Authorization: server!.headers[0]!.value },
          },
        }),
      );
      await client.callTool({
        name: 'create_task',
        arguments: { title: 'Hello from Antigravity CLI' },
      });
      await client.close();
      says(tools, 'Added it.');
    }, ANTIGRAVITY);

    const report = await checkAcpReply('antigravity', {
      find: agent.find,
      spawn: agent.spawn,
      home,
    });

    expect(report.reply).toEqual({
      text: 'Added it.',
      error: null,
      changes: ['task-created'],
    });
    expect(report.tasks).toEqual({
      after: ['Hello from Antigravity CLI'],
      undone: [],
    });
    expect(report.lines[0]).toContain('acp --process-per-session');
    expect(report.lines.some((line) => line.startsWith('> '))).toBe(true);
    expect(report.lines.some((line) => line.includes('session/new'))).toBe(
      true,
    );
  });
});
