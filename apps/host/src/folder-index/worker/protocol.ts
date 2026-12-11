import type { FolderIndexState, RpcResult } from '@ariadne/contracts';
import type { SearchRules } from '../../project-files/left-out.ts';

/** What a search inside files answers. */
export type TextSearchResult = RpcResult<'projectFiles.searchText'>;

/** How far a folder's index is, and the space it takes on disk. */
export interface FolderIndexStatus {
  state: FolderIndexState;
  bytes: number;
}

/** What the worker is started with. */
export interface WorkerSettings {
  /** The folder for index files; none keeps every index in memory. */
  folder: string | undefined;
  /** How long a folder's last check serves searches before another runs. */
  freshMs: number;
  /** The rest after every `PAUSE_EVERY` files read, so the disk stays free. */
  pauseMs: number;
  /** Whether to watch folders for changes, rather than check them on search. */
  watch: boolean;
  /** How long changes must stop before they are read. */
  quietMs: number;
  /** How long the first reads wait, so they stay out of the app's start. */
  holdMs: number;
}

/** Messages to the worker. */
export type ToWorker =
  /**
   * Every linked folder, with what search leaves out of each (none when
   * missing): new ones are read, the others' indexes deleted.
   */
  | { type: 'folders'; folders: string[]; rules: Record<string, SearchRules> }
  | { type: 'search'; id: number; folders: string[]; query: string }
  /** Answers each folder's state and disk use. */
  | { type: 'status'; id: number; folders: string[] }
  /** Deletes a folder's index and reads the folder from the start. */
  | { type: 'readAgain'; id: number; folder: string }
  /** Answers once no folder is being read. */
  | { type: 'settled'; id: number }
  /** Stops reading and closes every index, then answers. */
  | { type: 'close'; id: number };

/** Messages from the worker, each answering one with the same `id`. */
export type FromWorker =
  | { type: 'found'; id: number; result: TextSearchResult }
  | { type: 'status'; id: number; folders: FolderIndexStatus[] }
  | { type: 'done'; id: number }
  | { type: 'failed'; id: number; message: string };
