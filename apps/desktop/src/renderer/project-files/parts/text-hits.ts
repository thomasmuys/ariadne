import {
  fileNameOf,
  type FolderIndexState,
  type RpcResult,
  type TextHit,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { fileRow, hintItem, placeItems, type FileActions } from './rows.ts';

type TextAnswer = RpcResult<'projectFiles.searchText'>;

/** The lines found in one file, in the order the host gave them. */
export interface FileHits {
  path: string;
  within: string;
  lines: TextHit[];
}

/** A piece of a found line: matched words are `match`. */
export interface LinePart {
  text: string;
  match: boolean;
}

/** Hits grouped by their file, files in the order they first appear. */
export function hitsByFile(hits: readonly TextHit[]): FileHits[] {
  const files = new Map<string, FileHits>();
  for (const hit of hits) {
    let file = files.get(hit.path);
    if (!file) {
      file = { path: hit.path, within: hit.within, lines: [] };
      files.set(hit.path, file);
    }
    file.lines.push(hit);
  }
  return [...files.values()];
}

/**
 * A found line split into plain and matched pieces, without its leading
 * indentation. Marks out of order, overlapping or past the end are
 * clamped, so a bad answer can never repeat or lose text.
 */
export function lineParts(hit: Pick<TextHit, 'text' | 'marks'>): LinePart[] {
  const indent = hit.text.length - hit.text.trimStart().length;
  const text = hit.text.slice(indent);
  const parts: LinePart[] = [];
  let at = 0;
  const marks = [...hit.marks].sort((a, b) => a.start - b.start);
  for (const mark of marks) {
    const start = Math.max(at, mark.start - indent);
    const end = Math.min(text.length, mark.end - indent);
    if (end <= start) continue;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/**
 * What the folders' indexes say while some are still read the first time
 * ("Reading files: 40,000 of 150,000"), or nothing once all are ready.
 */
export function readingNote(
  folders: readonly FolderIndexState[],
): string | undefined {
  let read = 0;
  let total = 0;
  let reading = false;
  for (const folder of folders) {
    if (folder.state !== 'reading') continue;
    reading = true;
    read += folder.read;
    total += folder.total;
  }
  if (!reading) return undefined;
  if (total === 0) return 'Reading files…';
  return `Reading files: ${read.toLocaleString()} of ${total.toLocaleString()}`;
}

/** A line for each folder whose index failed, with the reason. */
export function failedNotes(folders: readonly FolderIndexState[]): string[] {
  return folders.flatMap((folder) =>
    folder.state === 'failed'
      ? [`Can’t search inside ${folder.folder}: ${folder.message}`]
      : [],
  );
}

/** Where a file is inside its linked folder: the folder part of `within`. */
export function placeOf(within: string): string | undefined {
  const cut = within.lastIndexOf('/');
  return cut > 0 ? within.slice(0, cut) : undefined;
}

/** The rows of one file in the "In files" group, kept while it stays found. */
interface FileHitRows {
  item: HTMLLIElement;
  list: HTMLUListElement;
  lines: Map<number, HTMLLIElement>;
}

/**
 * The "In files" group's rows: a file's row (like a name hit, with its
 * actions) and under it each found line with its number and the searched
 * words marked. Rows of files and lines found again stay, so focus holds
 * while a folder still being read adds hits.
 */
export function createTextHitRows(actions: FileActions) {
  let files = new Map<string, FileHitRows>();
  // One note for the reading progress, kept so screen readers hear it change.
  const readingItem = hintItem('');
  readingItem.setAttribute('role', 'status');

  /** Each line row's way to take the hit drawn into it. */
  const lineHits = new WeakMap<HTMLLIElement, (hit: TextHit) => void>();

  /**
   * A found line's row: the line opens the file, and two quiet buttons link
   * it into a page or ask an agent about it. `hit` is read when pressed, so
   * a row kept across answers acts on the line as last drawn.
   */
  function lineRow(name: string, first: TextHit): HTMLLIElement {
    let hit = first;
    const key = `${first.path}:${first.line}`;
    const label = `${name}:${first.line}`;
    const open = button('', () => actions.open(hit.path), {
      className: 'file-item file-line-item',
      title: 'Open in its app',
    });
    open.dataset.focusKey = `line:${key}`;
    const row = el('div', { className: 'file-row' }, open);
    const link = button(
      'Link in page…',
      () => actions.linkInPage(hit.path, label, row, hit.line),
      { className: 'quiet small' },
    );
    link.dataset.focusKey = `link:${key}`;
    link.setAttribute('aria-label', `Link ${label} in a page`);
    const buttons = el('span', { className: 'file-actions' }, link);
    const { askAgent } = actions;
    if (askAgent) {
      const ask = button(
        'Ask an agent…',
        () => askAgent({ path: hit.path, line: hit.line, text: hit.text }),
        { className: 'quiet small' },
      );
      ask.dataset.focusKey = `ask:${key}`;
      ask.setAttribute('aria-label', `Ask an agent about ${label}`);
      buttons.append(ask);
    }
    row.append(buttons);
    const item = el('li', { className: 'file-line' }, row);
    lineHits.set(item, (next) => (hit = next));
    return item;
  }

  /** Draws a line's number and words into its row, keeping the row itself. */
  function fillLine(row: HTMLLIElement, name: string, hit: TextHit): void {
    lineHits.get(row)?.(hit);
    const open = row.querySelector<HTMLButtonElement>('.file-line-item')!;
    // Redrawn only when it changed: a poll must not replace what is pressed.
    const drawn = JSON.stringify([hit.text, hit.marks]);
    if (row.dataset.drawn === drawn) return;
    row.dataset.drawn = drawn;
    const words = el('span', { className: 'file-line-text' });
    const parts = lineParts(hit);
    for (const part of parts)
      words.append(
        part.match ? el('mark', { textContent: part.text }) : part.text,
      );
    const number = el('span', {
      className: 'file-line-number',
      textContent: String(hit.line),
    });
    number.setAttribute('aria-hidden', 'true');
    open.replaceChildren(number, words);
    const said = parts.map((part) => part.text).join('');
    open.setAttribute('aria-label', `${name}, line ${hit.line}: ${said}`);
  }

  /** The rows for `hits`, in order; rows of files no longer found go. */
  function rows(hits: readonly TextHit[]): HTMLLIElement[] {
    const next = new Map<string, FileHitRows>();
    for (const found of hitsByFile(hits)) {
      const name = fileNameOf(found.path);
      let kept = files.get(found.path);
      if (!kept) {
        const item = fileRow(
          { path: found.path, name, detail: placeOf(found.within) },
          actions,
        );
        const list = el('ul', { className: 'file-list file-lines' });
        item.append(list);
        kept = { item, list, lines: new Map() };
      }
      const lines = new Map<number, HTMLLIElement>();
      for (const hit of found.lines) {
        const row = kept.lines.get(hit.line) ?? lineRow(name, hit);
        fillLine(row, name, hit);
        lines.set(hit.line, row);
      }
      kept.lines = lines;
      placeItems(kept.list, [...lines.values()]);
      next.set(found.path, kept);
    }
    files = next;
    return [...next.values()].map((kept) => kept.item);
  }

  return {
    /**
     * Draws an answer into `list`: how far folders are read and which
     * failed, the found files and lines, then a hint when none were found
     * or the matches were cut short. Says whether a folder is still read.
     */
    draw(list: HTMLElement, query: string, answer: TextAnswer): boolean {
      const { hits, truncated, folders } = answer;
      const reading = readingNote(folders);
      const notes = failedNotes(folders).map(hintItem);
      if (reading) {
        if (readingItem.textContent !== reading)
          readingItem.textContent = reading;
        notes.unshift(readingItem);
      }
      const hints = [];
      if (hits.length === 0 && !reading)
        hints.push(hintItem(`No files have “${query}” in them.`));
      else if (truncated)
        hints.push(
          hintItem('Only the first matches show. Type more to narrow them.'),
        );
      placeItems(list, [...notes, ...rows(hits), ...hints]);
      return reading !== undefined;
    },
    /** Forgets every row, for a new search. */
    clear() {
      files = new Map();
    },
    get size() {
      return files.size;
    },
  };
}
