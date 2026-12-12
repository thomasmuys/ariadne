import { sharedNameProblem, type SharedEntry } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import { addedText, detailText, rowName } from '../list-state.ts';

/** How a row is drawn: picked, under the keys, or being renamed. */
export interface RowLook {
  picked: boolean;
  cursor: boolean;
}

/** A row's stamp: a drawn row whose stamp changed is drawn again. */
export function rowStamp(entry: SharedEntry, look: RowLook): string {
  return [
    entry.name,
    entry.size ?? '',
    entry.addedAt,
    entry.new,
    look.picked,
    look.cursor,
  ].join('|');
}

/**
 * One file or folder: its icon, name, a New mark, its size (or Folder) and
 * when it came in. An option of the list, focusable while the keys are on
 * it; the list handles its clicks and keys.
 */
export function drawRow(entry: SharedEntry, look: RowLook): HTMLLIElement {
  const row = el('li', { className: 'shared-row' });
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(look.picked));
  row.setAttribute('aria-label', rowName(entry));
  row.dataset.path = entry.path;
  row.dataset.kind = entry.kind;
  row.tabIndex = look.cursor ? 0 : -1;
  const name = el('span', {
    className: 'shared-name',
    textContent: entry.name,
  });
  name.title = entry.name;
  row.append(icon(entry.kind === 'folder' ? 'folder' : 'file'), name);
  if (entry.new)
    row.append(el('span', { className: 'shared-new', textContent: 'New' }));
  row.append(
    el('span', { className: 'shared-detail', textContent: detailText(entry) }),
    el('span', {
      className: 'shared-added',
      textContent: addedText(entry.addedAt),
    }),
  );
  return row;
}

/**
 * A field over a row's name for **Rename** or a new folder's name. Enter
 * keeps the name (once it is one every system takes), Esc puts it back;
 * leaving the field keeps a good name too. `done` gets the name, or
 * undefined for none.
 */
export function renameField(
  row: HTMLElement,
  name: string,
  done: (name: string | undefined) => void,
): HTMLInputElement {
  const field = el('input', {
    className: 'field small shared-rename',
    value: name,
  });
  field.setAttribute('aria-label', `New name for ${name}`);
  const problem = el('span', { className: 'shared-problem', hidden: true });
  problem.id = `${row.id || 'shared'}-problem`;
  let ended = false;
  const end = (keep: boolean) => {
    if (ended) return;
    const typed = field.value.trim();
    const why = keep && typed !== name ? sharedNameProblem(typed) : undefined;
    if (why !== undefined) {
      field.setAttribute('aria-invalid', 'true');
      problem.textContent = why;
      problem.hidden = false;
      field.setAttribute('aria-describedby', problem.id);
      return;
    }
    ended = true;
    field.remove();
    problem.remove();
    done(keep && typed !== name ? typed : undefined);
  };
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      end(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      end(false);
    }
  });
  // Says what won't do while typing; an empty field waits for Enter.
  field.addEventListener('input', () => {
    const typed = field.value.trim();
    const why = typed === '' ? undefined : sharedNameProblem(typed);
    if (why === undefined) field.removeAttribute('aria-invalid');
    else field.setAttribute('aria-invalid', 'true');
    problem.textContent = why ?? '';
    problem.hidden = why === undefined;
    if (why === undefined) field.removeAttribute('aria-describedby');
    else field.setAttribute('aria-describedby', problem.id);
  });
  // Leaving with a name that won't do puts the old one back.
  field.addEventListener('blur', () => {
    end(sharedNameProblem(field.value.trim()) === undefined);
    if (!ended) end(false);
  });
  const nameSpan = row.querySelector('.shared-name');
  nameSpan?.after(field, problem);
  field.focus();
  // The name without its extension, as file managers select it.
  const dot = name.lastIndexOf('.');
  field.setSelectionRange(
    0,
    row.dataset.kind === 'file' && dot > 0 ? dot : name.length,
  );
  return field;
}
