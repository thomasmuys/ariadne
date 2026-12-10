import type { DiagnosticFilter } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** Puts text on the clipboard: an entry or the entries shown. */
export const COPY_DIAGNOSTICS_CHANNEL = 'ariadne:diagnostics-copy';
/** Saves the entries that match a filter to a text or JSON file. */
export const EXPORT_DIAGNOSTICS_CHANNEL = 'ariadne:diagnostics-export';

/** What only main does for Settings > Diagnostics: the clipboard and files. */
export interface DiagnosticsApi {
  copyDiagnostics(text: string): Promise<void>;
  /**
   * Asks where to save the entries that match `filter`, then saves them as
   * text or JSON by the name's extension. Resolves to how many were saved,
   * or undefined when the user cancelled.
   */
  exportDiagnostics(filter: DiagnosticFilter): Promise<number | undefined>;
}

export function diagnosticsApi(ipc: RendererIpc): DiagnosticsApi {
  return {
    copyDiagnostics: (text) =>
      ipc.invoke(COPY_DIAGNOSTICS_CHANNEL, text) as Promise<void>,
    exportDiagnostics: (filter) =>
      ipc.invoke(EXPORT_DIAGNOSTICS_CHANNEL, filter) as Promise<
        number | undefined
      >,
  };
}
