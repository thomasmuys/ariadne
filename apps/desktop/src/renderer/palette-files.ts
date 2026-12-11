import {
  fileNameOf,
  MATCH_END,
  MATCH_START,
  MIN_TEXT_QUERY,
  type RpcResult,
  type TextHit,
} from '@ariadne/contracts';
import type { PaletteHit } from './palette.ts';
import { commandQuery } from './palette.ts';
import { lineParts } from './project-files/line-parts.ts';

type TextAnswer = RpcResult<'projectFiles.searchText'>;

/** What to look for, and in which project's linked folders. */
export interface FileQuery {
  projectId: string;
  query: string;
  /** Most files to list a line from; `MAX_FILE_HITS` when not said. */
  most?: number;
}

/** Most files the palette lists lines from for one search. */
export const MAX_FILE_HITS = 5;

/** Said after a file line's title, so it reads apart from pages. */
export const FILE_TAG = 'In files';

/**
 * A found line as a palette row: the file's name and line number, then the
 * line with the searched words marked the way page snippets are.
 */
export function fileHit(hit: TextHit): PaletteHit {
  const snippet = lineParts(hit)
    .map(({ text, match }) => {
      // The file's own marker characters must not read as matches.
      const plain = text.replaceAll(MATCH_START, '').replaceAll(MATCH_END, '');
      return match ? `${MATCH_START}${plain}${MATCH_END}` : plain;
    })
    .join('');
  return {
    kind: 'file',
    id: hit.path,
    title: `${fileNameOf(hit.path)}:${hit.line}`,
    snippet,
    path: hit.path,
    tag: FILE_TAG,
  };
}

/** The first line of each of the first `most` files found. */
export function fileHits(
  hits: readonly TextHit[],
  most = MAX_FILE_HITS,
): PaletteHit[] {
  const seen = new Set<string>();
  const rows: PaletteHit[] = [];
  for (const hit of hits) {
    if (seen.has(hit.path)) continue;
    seen.add(hit.path);
    rows.push(fileHit(hit));
    if (rows.length === most) break;
  }
  return rows;
}

/** Whether a query can look inside files: long enough, and not for commands. */
export function wantsFiles(query: string): boolean {
  return (
    query.trim().length >= MIN_TEXT_QUERY && commandQuery(query) === undefined
  );
}

/**
 * Searches inside one project's files with at most one call on its way:
 * a query typed while one runs waits for it, and only the newest waiting
 * one is sent. A query that never went out finds nothing, so a burst of
 * typing never piles searches up in the host. A call the host never
 * answers still ends: the bridge times every call out.
 */
export function queueFileSearch(
  search: (asked: FileQuery) => Promise<TextAnswer>,
): (asked: FileQuery) => Promise<PaletteHit[]> {
  let busy = false;
  let waiting:
    | { asked: FileQuery; answer: (hits: Promise<PaletteHit[]>) => void }
    | undefined;

  const send = (asked: FileQuery): Promise<PaletteHit[]> => {
    busy = true;
    let call: Promise<TextAnswer>;
    try {
      call = search(asked);
    } catch (error) {
      // Even a throw must end the call, or no search would go out again.
      call = Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    const next = () => {
      busy = false;
      const queued = waiting;
      waiting = undefined;
      if (queued) queued.answer(send(queued.asked));
    };
    call.then(next, next);
    return call.then((answer) => fileHits(answer.hits, asked.most));
  };

  return (asked) => {
    if (!busy) return send(asked);
    // Only the newest query waits; the one it replaces finds nothing.
    waiting?.answer(Promise.resolve([]));
    return new Promise((answer) => {
      waiting = { asked, answer };
    });
  };
}
