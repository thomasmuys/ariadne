import type { ConversationMessage } from '@ariadne/contracts';
import { el } from '../../dom.ts';

/** Failures stand alone so closing a successful run never hides a problem. */
export function toolHistory(message: ConversationMessage): HTMLElement[] {
  const rows: HTMLElement[] = [];
  let labels: string[] = [];
  function flush() {
    if (!labels.length) return;
    const count = labels.length;
    const summary = el('summary', {
      textContent: count === 1 ? 'Used 1 tool' : `Used ${String(count)} tools`,
    });
    summary.dataset.focusKey = `tools-${String(message.id)}-${String(rows.length)}`;
    rows.push(
      el(
        'details',
        { className: 'chat-tools' },
        summary,
        el('ol', {}, ...labels.map((textContent) => el('li', { textContent }))),
      ),
    );
    labels = [];
  }
  for (const tool of message.tools ?? []) {
    if (tool.newGroup || tool.failed) flush();
    if (tool.failed)
      rows.push(
        el('p', {
          className: 'chat-error',
          textContent: `Failed: ${tool.label}`,
        }),
      );
    else labels.push(tool.label);
  }
  flush();
  return rows;
}
