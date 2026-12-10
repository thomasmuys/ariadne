import {
  DiagnosticFilter,
  type DiagnosticEntry,
  type DiagnosticLevel,
} from '@ariadne/contracts';
import { BrowserWindow, clipboard, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  COPY_DIAGNOSTICS_CHANNEL,
  EXPORT_DIAGNOSTICS_CHANNEL,
} from './channels.ts';
import { exportContents } from './export.ts';
import { createForwarder } from './forward.ts';

/** Most entries one export saves. */
const MAX_EXPORT = 10_000;
/** Most text one copy puts on the clipboard. */
const MAX_COPY = 1024 * 1024;

/**
 * The main side of diagnostics: the app's own warnings and errors go to the
 * host's log, and windows copy and export entries through main.
 */
export function setUpDiagnostics({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  forwardConsole(client);
  windows.handle(COPY_DIAGNOSTICS_CHANNEL, async (_event, text) => {
    if (typeof text !== 'string' || text.length > MAX_COPY)
      throw new Error('Nothing to copy');
    await clipboard.writeText(text);
  });
  windows.handle(EXPORT_DIAGNOSTICS_CHANNEL, async (event, raw) => {
    const filter = DiagnosticFilter.parse(raw);
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.SaveDialogOptions = {
      title: 'Export diagnostics',
      defaultPath: `ariadne-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`,
      filters: [
        { name: 'Text', extensions: ['txt'] },
        { name: 'JSON', extensions: ['json'] },
      ],
    };
    const { canceled, filePath } = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return undefined;
    const entries = await allEntries(client, filter);
    await writeFile(filePath, exportContents(entries, filePath, new Date()), {
      mode: 0o600,
    });
    return entries.length;
  });
}

/** Every entry that matches, page by page, up to `MAX_EXPORT`. */
async function allEntries(
  client: HostClient,
  filter: DiagnosticFilter,
): Promise<DiagnosticEntry[]> {
  const entries: DiagnosticEntry[] = [];
  let after: string | undefined;
  while (entries.length < MAX_EXPORT) {
    const page = await client.call('diagnostics.list', {
      ...filter,
      limit: 200,
      ...(after ? { after } : {}),
    });
    entries.push(...page.entries);
    after = page.entries.at(-1)?.id;
    if (!page.more || after === undefined) break;
  }
  return entries.slice(0, MAX_EXPORT);
}

/** Sends the main process's console warnings and errors to the host too. */
function forwardConsole(client: HostClient): void {
  const forwarder = createForwarder({
    send: (entry) => client.call('diagnostics.record', entry),
    connected: () => client.state.status === 'connected',
  });
  client.onState((state) => {
    if (state.status === 'connected') forwarder.flush();
  });
  const levels: Record<'error' | 'warn', DiagnosticLevel> = {
    error: 'error',
    warn: 'warning',
  };
  for (const method of ['error', 'warn'] as const) {
    const original = console[method].bind(console);
    console[method] = (...values: unknown[]) => {
      original(...values);
      try {
        forwarder.logCall(levels[method], values);
      } catch {
        // A value that throws when read stays on the console only.
      }
    };
  }
}
