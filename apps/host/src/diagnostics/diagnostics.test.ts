import type { DiagnosticEntry } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { DiagnosticsLog } from './log.ts';

const TOKEN = createHostToken();
const MCP_TOKEN = 'b'.repeat(43);
const SECRET = 'kQ7vR2xP9mL4nT8wZ3yB6cF1hJ5dG0sA';

let host: RunningHost;
let log: DiagnosticsLog;
let agent: Client;

beforeEach(async () => {
  log = new DiagnosticsLog();
  host = await startHost({
    token: TOKEN,
    databasePath: ':memory:',
    port: 0,
    mcp: { token: MCP_TOKEN, port: 0 },
    diagnostics: log,
  });
  agent = new Client({ name: 'test', version: '1.0.0' });
  await agent.connect(
    new StreamableHTTPClientTransport(new URL(host.mcpUrl!), {
      requestInit: { headers: { Authorization: `Bearer ${MCP_TOKEN}` } },
    }),
  );
});
afterEach(async () => {
  await agent.close();
  await host.close();
});

async function recentDiagnostics(args: Record<string, unknown>) {
  const answer = (await agent.callTool({
    name: 'recent_diagnostics',
    arguments: args,
  })) as { content: { text: string }[] };
  return answer.content[0]?.text ?? '';
}

describe('diagnostics over RPC and MCP', () => {
  it('lists what a window recorded, redacted, and agents read the same', async () => {
    const client = await connectClient(host.url, TOKEN);
    log.logCall(
      'warning',
      ['[backups] backup failed', new Error('EACCES')],
      'host',
    );
    await client.call('diagnostics.record', {
      level: 'error',
      source: 'window',
      message: `Uncaught TypeError with token=${SECRET}`,
      details: { 'error.stack': 'at draw (renderer.js:1:2)', body: 'Hi Ann' },
    });

    const listed = result<{ entries: DiagnosticEntry[]; sources: string[] }>(
      await client.call('diagnostics.list', { level: 'warning' }),
    );
    expect(listed.sources).toEqual(['backups', 'window']);
    expect(listed.entries.map((e) => [e.source, e.message])).toEqual([
      ['window', 'Uncaught TypeError with token=[secret, 32 chars]'],
      ['backups', 'backup failed'],
    ]);
    expect(listed.entries[0]?.details).toEqual({
      'error.stack': 'at draw (renderer.js:1:2)',
      body: '[text, 6 chars]',
    });

    const text = await recentDiagnostics({ source: 'window' });
    expect(text).toContain(
      'error [window] Uncaught TypeError with token=[secret, 32 chars]',
    );
    expect(text).toContain('    body: [text, 6 chars]');
    expect(text).not.toContain('backup failed');
    expect(text).not.toContain(SECRET);
    expect(await recentDiagnostics({ search: 'EACCES' })).toContain(
      'warning [backups] backup failed',
    );
    expect(await recentDiagnostics({ search: 'nothing like it' })).toBe(
      'No diagnostics entries match.',
    );
    client.socket.close();
  });

  it('keeps slow entries from a window and lists them under their kind', async () => {
    const client = await connectClient(host.url, TOKEN);
    await client.call('diagnostics.record', {
      level: 'info',
      kind: 'slow',
      source: 'window',
      message: 'Opening Tasks took 420 ms',
      details: { view: 'tasks', ms: '420' },
    });
    log.record({ level: 'info', source: 'window', message: 'not slow' });

    const listed = result<{ entries: DiagnosticEntry[] }>(
      await client.call('diagnostics.list', { level: 'info', kind: 'slow' }),
    );
    expect(listed.entries.map((e) => [e.kind, e.message])).toEqual([
      ['slow', 'Opening Tasks took 420 ms'],
    ]);
    const text = await recentDiagnostics({ kind: 'slow' });
    expect(text).toContain('info slow [window] Opening Tasks took 420 ms');
    expect(text).not.toContain('not slow');
    client.socket.close();
  });

  it('refuses a client that writes as the host', async () => {
    const client = await connectClient(host.url, TOKEN);
    const answer = await client.call('diagnostics.record', {
      level: 'error',
      source: 'host',
      message: 'pretend',
    });
    expect('error' in answer && answer.error.code).toBe('invalid_params');
    client.socket.close();
  });
});
