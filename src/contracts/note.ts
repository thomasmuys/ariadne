export interface EditorDocument {
  readonly formatVersion: 1;
  readonly document: EditorNode;
}
export interface EditorNode {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: readonly EditorNode[];
  readonly text?: string;
  readonly marks?: readonly {
    readonly type: string;
    readonly attrs?: Readonly<Record<string, unknown>>;
  }[];
}

export const noteCommandChannel = 'ariadne:note-command:v1';
export const noteReadChannel = 'ariadne:note-read:v1';
export const noteListChannel = 'ariadne:note-list:v1';
export const noteNotificationsChannel = 'ariadne:note-notifications:v1';
export const noteChangedChannel = 'ariadne:note-changed:v1';

export type NoteCommandInput =
  | {
      readonly kind: 'create';
      readonly expectedRevision: 0;
      readonly idempotencyKey: string;
      readonly title: string;
      readonly editor: EditorDocument;
    }
  | {
      readonly kind: 'save';
      readonly itemId: string;
      readonly expectedRevision: number;
      readonly idempotencyKey: string;
      readonly title: string;
      readonly editor: EditorDocument;
    };
export interface NoteView {
  readonly itemId: string;
  readonly title: string;
  readonly editor: EditorDocument;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export type NoteListEntry =
  | { readonly status: 'ready'; readonly note: NoteView }
  | {
      readonly status: 'unsupported';
      readonly itemId: string;
      readonly title: string;
      readonly reason: string;
    };
export type NoteReadResult =
  | { readonly status: 'ready'; readonly note: NoteView }
  | { readonly status: 'missing' }
  | { readonly status: 'unsupported' | 'retryable'; readonly reason: string };
export type NoteWriteResult =
  | {
      readonly status: 'saved';
      readonly note: NoteView;
      readonly sequence: number;
    }
  | {
      readonly status: 'replayed';
      readonly note: NoteView;
      readonly sequence: number;
    }
  | {
      readonly status: 'conflict';
      readonly base: NoteView | null;
      readonly current: NoteView;
    }
  | {
      readonly status: 'missing' | 'invalid' | 'unsupported' | 'retryable';
      readonly reason: string;
    };
export interface NoteChange {
  readonly sequence: number;
  readonly itemId: string;
  readonly revision: number;
}

export function isNoteChange(value: unknown): value is NoteChange {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sequence' in value &&
    Number.isSafeInteger(value.sequence) &&
    'revision' in value &&
    Number.isSafeInteger(value.revision) &&
    'itemId' in value &&
    typeof value.itemId === 'string'
  );
}
function isNote(value: unknown): value is NoteView {
  return (
    typeof value === 'object' &&
    value !== null &&
    'itemId' in value &&
    typeof value.itemId === 'string' &&
    'title' in value &&
    typeof value.title === 'string' &&
    'editor' in value &&
    typeof value.editor === 'object' &&
    value.editor !== null &&
    'revision' in value &&
    Number.isSafeInteger(value.revision) &&
    'createdAt' in value &&
    typeof value.createdAt === 'string' &&
    'updatedAt' in value &&
    typeof value.updatedAt === 'string'
  );
}
export function isNoteRead(value: unknown): value is NoteReadResult {
  if (typeof value !== 'object' || value === null || !('status' in value))
    return false;
  if (value.status === 'ready') return 'note' in value && isNote(value.note);
  if (value.status === 'missing') return true;
  return (
    (value.status === 'unsupported' || value.status === 'retryable') &&
    'reason' in value &&
    typeof value.reason === 'string'
  );
}
export function isNoteListEntry(value: unknown): value is NoteListEntry {
  if (typeof value !== 'object' || value === null || !('status' in value))
    return false;
  if (value.status === 'ready') return 'note' in value && isNote(value.note);
  return (
    value.status === 'unsupported' &&
    'itemId' in value &&
    typeof value.itemId === 'string' &&
    'title' in value &&
    typeof value.title === 'string' &&
    'reason' in value &&
    typeof value.reason === 'string'
  );
}
export function isNoteWrite(value: unknown): value is NoteWriteResult {
  if (typeof value !== 'object' || value === null || !('status' in value))
    return false;
  if (value.status === 'saved' || value.status === 'replayed')
    return (
      'note' in value &&
      isNote(value.note) &&
      'sequence' in value &&
      Number.isSafeInteger(value.sequence)
    );
  if (value.status === 'conflict')
    return (
      'current' in value &&
      isNote(value.current) &&
      'base' in value &&
      (value.base === null || isNote(value.base))
    );
  return (
    ['missing', 'invalid', 'unsupported', 'retryable'].includes(
      String(value.status),
    ) &&
    'reason' in value &&
    typeof value.reason === 'string'
  );
}
