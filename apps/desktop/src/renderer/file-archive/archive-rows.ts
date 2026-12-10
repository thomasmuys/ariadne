import { fileKind, fileUrl, type ArchivedFile } from '@ariadne/contracts';
import { deleteButton } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { archivedLabel, archivedMeta, archivedName } from './archived-files.ts';

/** What a row in the File archive does. */
export interface RowActions {
  open(file: ArchivedFile): void;
  remove(file: ArchivedFile): void;
}

/** One archived file with Open and Delete forever. */
export function browseRow(
  file: ArchivedFile,
  actions: RowActions,
): HTMLLIElement {
  const name = `${archivedLabel(file)}, ${archivedMeta(file)}`;
  const open = button('Open', () => actions.open(file), {
    className: 'quiet small',
  });
  open.setAttribute('aria-label', `Open ${name}`);
  open.dataset.focusKey = `${file.id}:open`;
  const forever = deleteButton(
    name,
    () => actions.remove(file),
    'Delete forever',
  );
  forever.classList.add('danger');
  forever.dataset.focusKey = `${file.id}:delete`;
  return el(
    'li',
    { className: 'file-archive-row' },
    preview(file),
    describe(file),
    el('span', { className: 'file-archive-actions' }, open, forever),
  );
}

/** One archived file to pick, as one button. */
export function pickRow(
  file: ArchivedFile,
  choose: (file: ArchivedFile) => void,
): HTMLLIElement {
  const pick = el(
    'button',
    { type: 'button', className: 'file-archive-pick' },
    preview(file),
    describe(file),
  );
  pick.dataset.focusKey = `${file.id}:pick`;
  pick.addEventListener('click', () => choose(file));
  return el('li', { className: 'file-archive-row' }, pick);
}

/** An image's thumbnail, or a badge with what the file is. */
function preview(file: ArchivedFile): HTMLElement {
  if (fileKind(file.type) === 'image') {
    return el('img', {
      className: 'file-archive-preview',
      src: fileUrl(file.id),
      alt: '',
    });
  }
  const badge = el('span', {
    className: 'file-archive-preview file-archive-badge',
    textContent: archivedName(file).split('.').pop()?.toUpperCase() ?? '',
  });
  // The row's name already says what it is.
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}

/** What the file is, over its size and when it was added. */
function describe(file: ArchivedFile): HTMLElement {
  return el(
    'span',
    { className: 'file-archive-text' },
    el('span', {
      className: 'file-archive-name',
      textContent: archivedLabel(file),
    }),
    el('span', {
      className: 'file-archive-meta',
      textContent: archivedMeta(file),
    }),
  );
}
