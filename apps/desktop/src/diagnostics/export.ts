import { diagnosticText, type DiagnosticEntry } from '@ariadne/contracts';

/**
 * A file of diagnostics entries: JSON when the name ends in `.json`,
 * otherwise text, one entry after another as agents read them.
 */
export function exportContents(
  entries: readonly DiagnosticEntry[],
  path: string,
  exportedAt: Date,
): string {
  if (path.toLowerCase().endsWith('.json'))
    return `${JSON.stringify({ exportedAt: exportedAt.toISOString(), entries }, null, 2)}\n`;
  const head = `Ariadne diagnostics, exported ${exportedAt.toISOString()}: ${entries.length === 1 ? '1 entry' : `${entries.length} entries`}, newest first.`;
  return `${[head, '', ...entries.map(diagnosticText)].join('\n')}\n`;
}
