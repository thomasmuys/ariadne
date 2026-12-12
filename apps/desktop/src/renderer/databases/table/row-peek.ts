import type { Page } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { button, el } from '../../dom.ts';
import type { ShowNotice } from '../../notice.ts';
import { createPanelHead, keepOnOneLine } from '../../view-head.ts';
import { createPropertyBlock } from '../property-block.ts';

/*
 * A row beside its database's table (#996): its title to rename and its
 * properties to edit, as on the row page, and Open as page. It follows the
 * row the table's keyboard moves to, and closes when the row goes.
 */

export interface RowPeekOptions {
  /** The panel, an empty `aside` beside the view. */
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openWebLink'>;
  showError(error: unknown): void;
  notify: ShowNotice;
  /** Stores a title typed for row `id`. */
  rename(id: string, title: string): void;
  /** Opens row `id` as a page. */
  open(id: string): void;
  /** The peek closed: `byKey` when Escape or its button closed it. */
  closed(byKey: boolean): void;
  /** Stops following the host once it aborts (its table gone). */
  signal?: AbortSignal | undefined;
}

export interface RowPeek {
  /** Shows row `row` of database `databaseId`. */
  show(row: Page, databaseId: string): void;
  /** The row's title or icon changed elsewhere. */
  update(row: Page): void;
  close(byKey?: boolean): void;
  /** The row shown, if the peek is open. */
  readonly rowId: string | undefined;
  /** Puts the keyboard on the title. */
  focus(): void;
  setConnected(connected: boolean): void;
}

export function createRowPeek(options: RowPeekOptions): RowPeek {
  const { root } = options;
  let rowId: string | undefined;

  const head = createPanelHead(root, 'Row', 'Close the row (Esc)', () =>
    peek.close(true),
  );
  const openButton = button(
    'Open as page',
    () => {
      if (rowId) options.open(rowId);
    },
    { className: 'quiet small', title: 'Open the row as a page (Ctrl+Enter)' },
  );
  head.element.insertBefore(openButton, head.element.lastElementChild);
  const title = el('textarea', {
    className: 'doc-title row-peek-title',
    placeholder: 'Untitled',
  });
  title.setAttribute('aria-label', 'Row title');
  const properties = el('section', { className: 'row-properties' });
  properties.setAttribute('aria-label', 'Properties');
  const hint = el('p', {
    className: 'row-peek-hint',
    textContent: 'Open the row as a page to write in it.',
  });
  const scroller = el(
    'div',
    { className: 'row-peek-body' },
    title,
    properties,
    hint,
  );
  root.append(head.element, scroller);

  const block = createPropertyBlock({
    root: properties,
    api: options.api,
    showError: options.showError,
    notify: options.notify,
    onLeave: () => title.focus(),
    signal: options.signal,
  });

  keepOnOneLine(title);
  title.addEventListener('input', () => {
    if (rowId) options.rename(rowId, title.value);
  });
  root.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      peek.close(true);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (rowId) options.open(rowId);
    } else if (event.key === 'Enter' && event.target === title) {
      event.preventDefault();
    }
  });

  const peek: RowPeek = {
    show(row, databaseId) {
      const moved = row.id !== rowId;
      rowId = row.id;
      root.hidden = false;
      if (moved || document.activeElement !== title) title.value = row.title;
      block.show({ id: row.id, databaseId });
    },
    update(row) {
      if (row.id !== rowId || document.activeElement === title) return;
      title.value = row.title;
    },
    close(byKey = false) {
      if (rowId === undefined) return;
      rowId = undefined;
      block.show(undefined);
      root.hidden = true;
      options.closed(byKey);
    },
    get rowId() {
      return rowId;
    },
    focus: () => title.focus(),
    setConnected(connected) {
      title.readOnly = !connected;
      block.setConnected(connected);
    },
  };
  return peek;
}
