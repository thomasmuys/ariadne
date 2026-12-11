/**
 * The fields a letter key changes on a task in Tasks, with their letters,
 * in the order the palette offers them. Kept apart from `task-keys.ts`, so
 * the palette reads the ids without loading the task view.
 */
export const FIELD_LETTERS = {
  status: 's',
  priority: 'p',
  due: 'd',
  label: 'l',
  project: 'm',
} as const;

/** A field S, P, D, L or M changes. */
export type KeyField = keyof typeof FIELD_LETTERS;

/** Every field, in that order. */
export const KEY_FIELDS = Object.keys(FIELD_LETTERS) as KeyField[];

/** The field a letter (in either case) changes, if any. */
export const fieldOfLetter = (letter: string): KeyField | undefined =>
  KEY_FIELDS.find((field) => FIELD_LETTERS[field] === letter.toLowerCase());

/** The palette's command that changes `field` on the task with focus. */
export const keyCommandId = (field: KeyField) => `tasks.key.${field}`;

/** Those commands and Select (X), in the order the palette suggests them. */
export const TASK_KEY_COMMANDS: readonly string[] = [
  ...KEY_FIELDS.map(keyCommandId),
  'tasks.key.select',
];
