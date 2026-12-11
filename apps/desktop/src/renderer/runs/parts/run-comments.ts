import {
  diffLinesLabel,
  type RunComment,
  type RunCommentLine,
} from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** Where a comment goes: a file and the lines in its diff. */
export interface CommentPlace {
  path: string;
  from: RunCommentLine;
  to: RunCommentLine;
}

/**
 * The review comments of the run shown, as the host keeps them. The bar,
 * the diff and the reply box read them from here and hear of each change.
 */
export interface RunComments {
  /** The run whose comments these are. */
  readonly runId: string | undefined;
  /** Not sent yet, in the order the diff shows them (a new one last until the host's list comes). */
  drafts(): RunComment[];
  /** Sent with an earlier review: the latest review first, each in diff order. */
  sent(): RunComment[];
  /** Follows `runId`'s comments, loading them unless already shown. */
  show(runId: string | undefined): void;
  /** A run's comments changed, maybe in another window: loads them again. */
  heard(runId: string): void;
  add(place: CommentPlace, text: string): Promise<RunComment>;
  edit(id: string, text: string): Promise<void>;
  /** Deletes a comment, offering Undo. */
  remove(id: string): Promise<void>;
  onChange(listener: () => void): void;
  /** The field of a comment being written and not saved, if any. */
  unsaved(): HTMLElement | undefined;
  /** Says where to look for comments being written (the diff shown). */
  watchUnsaved(find: (() => HTMLElement | undefined) | undefined): void;
  /** Whether the review is on its way; its Send buttons say so. */
  readonly sending: boolean;
  setSending(on: boolean): void;
  /** The view is left: drop loads on their way. */
  cancel(): void;
}

/** How a comment names where it is: "game.ts, lines 4–9". */
export function commentPlaceLabel(place: CommentPlace): string {
  return `${place.path}, ${diffLinesLabel(place.from, place.to)}`;
}

export function createRunComments(context: RunsContext): RunComments {
  /** Every write asks again, so a list asked for before it never wins. */
  const loads = latestAnswer(() => context.visible);
  const listeners: (() => void)[] = [];
  let runId: string | undefined;
  let comments: RunComment[] = [];
  let findUnsaved: (() => HTMLElement | undefined) | undefined;
  let sending = false;

  function changed(): void {
    for (const listener of listeners) listener();
  }

  function load(): void {
    const id = runId;
    const mine = loads.ask();
    if (id === undefined) return;
    context.api.call('runComments.list', { id }).then((list) => {
      if (mine.stale() || runId !== id) return;
      comments = list;
      changed();
    }, context.onError);
  }

  /**
   * Lays a write's answer over the list, then asks for the host's list
   * again: that makes older loads stale and puts a new comment in its place.
   */
  function wrote(id: string, change: (list: RunComment[]) => RunComment[]) {
    if (runId !== id) return;
    comments = change(comments);
    changed();
    load();
  }

  async function addTo(
    id: string,
    { path, from, to }: CommentPlace,
    text: string,
  ): Promise<RunComment> {
    const comment = await context.api.call('runComments.add', {
      runId: id,
      path,
      from,
      to,
      text,
    });
    wrote(id, (list) => [...list, comment]);
    return comment;
  }

  return {
    get runId() {
      return runId;
    },
    drafts: () => comments.filter((comment) => comment.sentAt === null),
    sent: () =>
      comments
        .filter((comment) => comment.sentAt !== null)
        .sort((a, b) => b.sentAt!.localeCompare(a.sentAt!)),
    show(id) {
      if (id === runId) return;
      runId = id;
      comments = [];
      changed();
      load();
    },
    heard(id) {
      if (id === runId) load();
    },
    add(place, text) {
      if (runId === undefined) throw new Error('No run is shown.');
      return addTo(runId, place, text);
    },
    async edit(id, text) {
      const comment = await context.api.call('runComments.edit', { id, text });
      wrote(comment.runId, (list) =>
        list.map((each) => (each.id === id ? comment : each)),
      );
    },
    async remove(id) {
      const gone = await context.api.call('runComments.delete', { id });
      wrote(gone.runId, (list) => list.filter((each) => each.id !== id));
      const where = commentPlaceLabel(gone);
      context.onNotice(`Deleted the comment on ${where}.`, {
        label: 'Undo',
        name: `Undo: deleted the comment on ${where}.`,
        run: () =>
          void addTo(gone.runId, gone, gone.text).catch(context.onError),
      });
    },
    onChange(listener) {
      listeners.push(listener);
    },
    unsaved: () => findUnsaved?.(),
    watchUnsaved(find) {
      findUnsaved = find;
    },
    get sending() {
      return sending;
    },
    setSending(on) {
      sending = on;
      changed();
    },
    cancel() {
      loads.drop();
      // Loaded again when the view shows the run again.
      runId = undefined;
    },
  };
}
