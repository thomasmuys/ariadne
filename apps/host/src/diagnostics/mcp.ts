import {
  DiagnosticKind,
  DiagnosticLevel,
  DiagnosticSource,
  MAX_DIAGNOSTIC_SEARCH,
  diagnosticText,
  resourcePartName,
  type ResourcePart,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { text } from '../mcp-answer.ts';
import type { ReadResources } from '../resources/rpc.ts';
import type { DiagnosticsLog } from './log.ts';

/** Most entries one call returns. */
const MAX_ENTRIES = 50;
/** Most text one call returns, in characters. */
const MAX_CHARS = 30_000;

/**
 * Lets agents read the diagnostics log, read-only and already redacted, so
 * they can see what went wrong before they try to fix it.
 */
export function registerDiagnosticsTools(
  server: McpServer,
  log: DiagnosticsLog,
): void {
  server.registerTool(
    'recent_diagnostics',
    {
      title: 'Recent diagnostics',
      description: `Read Ariadne's diagnostics log, newest first: errors, warnings, notes and slowdowns from the host (and areas such as backups, runs, mail, calendars, mcp), the desktop app ("app") and its windows ("window"). Secrets and personal text are already left out. Returns at most ${MAX_ENTRIES} entries.`,
      inputSchema: {
        level: DiagnosticLevel.optional().describe(
          'The least serious level to include: "error", "warning" (warnings and errors) or "info" (everything, the default).',
        ),
        source: DiagnosticSource.optional().describe(
          'Only entries from this source, such as "backups" or "window".',
        ),
        kind: DiagnosticKind.optional().describe(
          'Only entries of this kind: "slow" lists what took longer than its budget (a host call over 200 ms, a view that opened over 300 ms, long frames while typing or scrolling).',
        ),
        search: z
          .string()
          .max(MAX_DIAGNOSTIC_SEARCH)
          .optional()
          .describe('Text the message or a detail contains, in any case.'),
        since: z.iso
          .datetime()
          .optional()
          .describe('Only entries at or after this ISO time.'),
        limit: z.number().int().min(1).max(MAX_ENTRIES).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({
      limit = 20,
      ...filter
    }: {
      level?: DiagnosticLevel | undefined;
      source?: string | undefined;
      kind?: DiagnosticKind | undefined;
      search?: string | undefined;
      since?: string | undefined;
      limit?: number | undefined;
    }) => {
      const { entries, more } = log.list({ ...filter, limit });
      if (entries.length === 0) return text('No diagnostics entries match.');
      const lines: string[] = [];
      let size = 0;
      for (const entry of entries) {
        const line = diagnosticText(entry);
        if (size + line.length > MAX_CHARS) {
          lines.push('Older entries were left out: narrow the filters.');
          break;
        }
        lines.push(line);
        size += line.length + 1;
      }
      if (more && lines.length === entries.length)
        lines.push('Older entries match too: narrow the filters or set since.');
      return text(lines.join('\n'));
    },
  );
}

/** The assistant gets the same figures as agents, without access to the log. */
export function registerResourceTool(
  server: McpServer,
  read: ReadResources,
): void {
  server.registerTool(
    'app_resource_use',
    {
      title: 'Memory and CPU use',
      description:
        "Read a current, timestamped snapshot of Ariadne's memory and CPU by part, as in Settings › Diagnostics. Web pages include browser tabs and embeds. Agent runs and tools are programs started by the background service.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const { at, use, desktop, programs } = await read();
      const total = desktop && programs ? 'Total' : 'Partial total';
      const lines = [
        `Ariadne at ${at} (CPU as a share of the whole computer)`,
        ...use.lines.map((line) => figures(resourcePartName(line), line)),
        figures(total, use),
      ];
      if (!desktop)
        lines.push('Desktop figures unavailable. Open Ariadne and try again.');
      if (!programs)
        lines.push(
          'Agent runs and tools unavailable. The process list could not be read.',
        );
      return text(lines.join('\n'));
    },
  );
}

function figures(name: string, { memoryMb, cpuPercent }: ResourcePart): string {
  const cpu = cpuPercent === null ? 'unavailable' : `${cpuPercent}%`;
  return `${name}: ${memoryMb} MB, CPU ${cpu}`;
}
