import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  appearancePreferencesSchema,
  isNoteRead,
  isNoteWrite,
  noteChangesResultSchema,
  noteCommandInputSchema,
  noteListResultSchema,
  noteReadInputSchema,
  noteReadResultSchema,
  validationIssues,
} from '../src/contracts/index.ts';
import { noteCommandSchema } from '../src/service/modules/content/index.ts';

const editor = {
  formatVersion: 1,
  document: { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
};
const note = {
  itemId: randomUUID(),
  title: 'Safe',
  editor,
  revision: 1,
  createdAt: '2026-09-23T10:00:00.000Z',
  updatedAt: '2026-09-23T10:00:00.000Z',
};

test('strict note and appearance wire schemas reject wrong types and extra fields', () => {
  expect(noteReadInputSchema.safeParse('bad-id').success).toBe(false);
  expect(
    noteCommandInputSchema.safeParse({
      kind: 'create',
      expectedRevision: 0,
      idempotencyKey: 'k',
      title: 'Safe',
      editor,
      path: 'C:/private',
    }).success,
  ).toBe(false);
  expect(
    appearancePreferencesSchema.safeParse({
      version: 1,
      density: 'compact',
      textSize: 'standard',
      private: true,
    }).success,
  ).toBe(false);
  expect(
    isNoteRead({ status: 'ready', note: { ...note, revision: '1' } }),
  ).toBe(false);
  expect(isNoteRead({ status: 'missing', private: true })).toBe(false);
  expect(isNoteWrite({ status: 'saved', note, sequence: '1' })).toBe(false);
  expect(
    noteChangesResultSchema.safeParse([
      { sequence: 1, itemId: 'bad-id', revision: 1 },
    ]).success,
  ).toBe(false);
});

test('editor admission rejects sparse, deep, cyclic and excessive payloads', () => {
  const sparse = new Array(1_000_000);
  const cycle: Record<string, unknown> = { type: 'doc' };
  cycle.content = [cycle];
  let deep: unknown = { type: 'paragraph', content: [] };
  for (let index = 0; index < 100; index++)
    deep = { type: 'blockquote', content: [deep] };
  for (const candidate of [
    { formatVersion: 1, document: { type: 'doc', content: sparse } },
    { formatVersion: 1, document: cycle },
    { formatVersion: 1, document: deep },
    {
      formatVersion: 1,
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'x'.repeat(2_000_001) }],
          },
        ],
      },
    },
  ]) {
    expect(
      noteCommandInputSchema.safeParse({
        kind: 'create',
        expectedRevision: 0,
        idempotencyKey: 'k',
        title: 'Safe',
        editor: candidate,
      }).success,
    ).toBe(false);
    expect(
      noteReadResultSchema.safeParse({
        status: 'ready',
        note: { ...note, editor: candidate },
      }).success,
    ).toBe(false);
  }
});

test('structured field errors are bounded and never echo private submitted values', () => {
  const omitted = noteCommandInputSchema.safeParse({
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: 'key',
    editor,
  });
  expect(omitted.success).toBe(false);
  if (!omitted.success)
    expect(validationIssues(omitted.error)).toContainEqual(
      expect.objectContaining({ code: 'required', path: 'title' }),
    );
  const parsed = noteCommandInputSchema.safeParse({
    kind: 'save',
    itemId: 'C:/private/secret',
    expectedRevision: 1,
    idempotencyKey: 'bad/path',
    title: '',
    editor,
  });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;
  const issues = validationIssues(parsed.error);
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.length).toBeLessThanOrEqual(8);
  expect(
    issues.every(
      (issue) => issue.path.length <= 128 && issue.message.length <= 128,
    ),
  ).toBe(true);
  expect(JSON.stringify(issues)).not.toMatch(/private|secret|bad\/path/);
  const wrongType = noteCommandInputSchema.safeParse({
    kind: 'save',
    itemId: 42,
    expectedRevision: 1,
    idempotencyKey: 'key',
    title: 'Safe',
    editor,
  });
  expect(wrongType.success).toBe(false);
  if (!wrongType.success)
    expect(validationIssues(wrongType.error)).toContainEqual(
      expect.objectContaining({ code: 'type', path: 'itemId' }),
    );
  expect(
    noteListResultSchema.safeParse([
      {
        status: 'unsupported',
        itemId: note.itemId,
        title: 'Safe',
        reason: 'Unsupported',
      },
      { status: 'ready', note },
    ]).success,
  ).toBe(true);
});

test('serialized editor expansion is reported as size without exposing its text', () => {
  const parsed = noteCommandSchema.safeParse({
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: 'escape-heavy',
    title: 'Safe',
    editor: {
      formatVersion: 1,
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '\0'.repeat(400_000) }],
          },
        ],
      },
    },
  });
  expect(parsed.success).toBe(false);
  if (!parsed.success)
    expect(validationIssues(parsed.error)).toContainEqual(
      expect.objectContaining({ code: 'size', path: 'editor' }),
    );
});
