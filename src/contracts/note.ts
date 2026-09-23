import { z } from 'zod';
import { hasBoundedShape, sequenceSchema, uuidV4Schema } from './validation.ts';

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

const markSchema = z.strictObject({
  type: z.enum(['bold', 'italic', 'strike', 'code']),
  attrs: z.record(z.string(), z.unknown()).optional(),
});
const nodeSchema: z.ZodType = z.lazy(() =>
  z.strictObject({
    type: z.enum([
      'doc',
      'paragraph',
      'heading',
      'bulletList',
      'orderedList',
      'listItem',
      'blockquote',
      'codeBlock',
      'horizontalRule',
      'hardBreak',
      'text',
      'table',
      'tableRow',
      'tableCell',
      'tableHeader',
      'itemReference',
      'anchor',
    ]),
    attrs: z.record(z.string(), z.unknown()).optional(),
    content: z.array(nodeSchema).optional(),
    text: z.string().optional(),
    marks: z.array(markSchema).optional(),
  }),
);
const editorShapeSchema = z.strictObject({
  formatVersion: z.literal(1),
  document: nodeSchema,
});
/** Admission is iterative before recursive Zod parsing; cyclic/deep data fails closed. */
export const editorDocumentSchema: z.ZodType<EditorDocument> =
  z.custom<EditorDocument>(
    (value) =>
      hasBoundedShape(value) && editorShapeSchema.safeParse(value).success,
  );
export const noteReadInputSchema = uuidV4Schema;
export const noteChangesInputSchema = sequenceSchema;
const titleSchema = z.string().trim().min(1).max(200);
const keySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9._:-]+$/);
export const noteCommandInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('create'),
    expectedRevision: z.literal(0),
    idempotencyKey: keySchema,
    title: titleSchema,
    editor: editorDocumentSchema,
  }),
  z.strictObject({
    kind: z.literal('save'),
    itemId: uuidV4Schema,
    expectedRevision: z.number().int().positive(),
    idempotencyKey: keySchema,
    title: titleSchema,
    editor: editorDocumentSchema,
  }),
]);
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

const reasonSchema = z.string().min(1).max(512);
const issueSchema = z.strictObject({
  code: z.enum(['required', 'type', 'format', 'size', 'unknown']),
  path: z.string().max(128),
  message: z.string().max(128),
});
const fieldErrorsSchema = z.array(issueSchema).max(8);
const noteViewSchema = z.strictObject({
  itemId: uuidV4Schema,
  title: z.string().max(200),
  editor: editorDocumentSchema,
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: false }),
  updatedAt: z.iso.datetime({ offset: false }),
});
export type NoteView = z.output<typeof noteViewSchema>;
export const noteReadResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ready'), note: noteViewSchema }),
  z.strictObject({ status: z.literal('missing') }),
  z.strictObject({
    status: z.literal('invalid'),
    reason: reasonSchema,
    fieldErrors: fieldErrorsSchema.optional(),
  }),
  z.strictObject({ status: z.literal('unsupported'), reason: reasonSchema }),
  z.strictObject({ status: z.literal('retryable'), reason: reasonSchema }),
]);
export type NoteReadResult = z.output<typeof noteReadResultSchema>;
export const noteWriteResultSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('saved'),
    note: noteViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({
    status: z.literal('replayed'),
    note: noteViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({
    status: z.literal('conflict'),
    base: noteViewSchema.nullable(),
    current: noteViewSchema,
  }),
  z.strictObject({ status: z.literal('missing'), reason: reasonSchema }),
  z.strictObject({
    status: z.literal('invalid'),
    reason: reasonSchema,
    fieldErrors: fieldErrorsSchema.optional(),
  }),
  z.strictObject({ status: z.literal('unsupported'), reason: reasonSchema }),
  z.strictObject({ status: z.literal('retryable'), reason: reasonSchema }),
]);
export type NoteWriteResult = z.output<typeof noteWriteResultSchema>;
export const noteListEntrySchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ready'), note: noteViewSchema }),
  z.strictObject({
    status: z.literal('unsupported'),
    itemId: uuidV4Schema,
    title: z.string().max(200),
    reason: reasonSchema,
  }),
]);
export type NoteListEntry = z.output<typeof noteListEntrySchema>;
export const noteListResultSchema = z.array(noteListEntrySchema);
export const noteChangeSchema = z.strictObject({
  sequence: sequenceSchema.positive(),
  itemId: uuidV4Schema,
  revision: sequenceSchema.positive(),
});
export type NoteChange = z.output<typeof noteChangeSchema>;
export const noteChangesResultSchema = z.array(noteChangeSchema).max(10_000);
export const isNoteRead = (value: unknown): value is NoteReadResult =>
  noteReadResultSchema.safeParse(value).success;
export const isNoteWrite = (value: unknown): value is NoteWriteResult =>
  noteWriteResultSchema.safeParse(value).success;
export const isNoteListEntry = (value: unknown): value is NoteListEntry =>
  noteListEntrySchema.safeParse(value).success;
export const isNoteChange = (value: unknown): value is NoteChange =>
  noteChangeSchema.safeParse(value).success;
