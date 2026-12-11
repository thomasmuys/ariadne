import type { CommentAuthor, CommentThread } from '@ariadne/contracts';
import type { Editor } from '@ariadne/editor';
import type { AriadneBridge } from '../../../ipc.ts';
import type { LatestAnswer } from '../../latest-answer.ts';

export interface CommentsPanelOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** The open page's editor, if a page is open. */
  editor: () => Editor | undefined;
  /** Called when the panel opens or closes, and when the open count changes. */
  onChange: (state: { visible: boolean; open: number }) => void;
  onError: (error: unknown) => void;
  newId?: () => string;
}

export const AUTHORS: Record<CommentAuthor, string> = {
  user: 'You',
  ai: 'AI',
  agent: 'Agent',
};

/** A comment being written for a new thread. */
export interface Composer {
  id: string;
  quote: string;
  /** The passage carries the thread's mark already. */
  marked: boolean;
  draft: string;
  sending: boolean;
}

/**
 * What the panel's parts share. Each part reads the fields live: another
 * part may have replaced `threads` or `composer` since.
 */
export interface CommentsContext {
  readonly root: HTMLElement;
  readonly api: CommentsPanelOptions['api'];
  readonly editor: () => Editor | undefined;
  readonly onError: (error: unknown) => void;
  /** The newest load or write wins. */
  readonly answers: LatestAnswer;
  pageId: string | undefined;
  threads: CommentThread[];
  /** The open page's threads were listed once. */
  loaded: boolean;
  /** The thread being looked at, whose passage stands out. */
  active: string | null;
  composer: Composer | undefined;
  showResolved: boolean;
  /** Replies typed but not sent, by thread. They survive redraws. */
  readonly drafts: Map<string, string>;
  /** Threads with a write on its way, so their buttons wait. */
  readonly busy: Set<string>;
  visible(): boolean;
  /** Redraws now, or with `force` false once the user is done typing. */
  redraw(force?: boolean): void;
  /** Highlights the open threads' passages in the editor. */
  highlight(): void;
  /** Tells the window the panel's state. */
  notify(): void;
  /** Marks a thread as the one being looked at, and shows it if `reveal`. */
  select(threadId: string | null, reveal?: boolean): void;
}
