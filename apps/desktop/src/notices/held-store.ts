import { readJsonFile, writeJsonFile } from '../json-file.ts';
import type { NoticeTarget, NoticeText } from './shown.ts';

/** A notice a pause holds back, as kept on disk (without its button). */
export interface StoredNotice {
  key: string;
  text: NoticeText;
  target: NoticeTarget;
}

/** At most this many are kept, as ShownNotices holds. */
const MAX_KEPT = 20;
/** Twenty notices with their words fit well within this. */
const MAX_FILE_CHARS = 64 * 1024;
const MAX_FIELD_CHARS = 1000;

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_FIELD_CHARS;

/** One kept notice, or undefined when it is not one of ours. */
function parseNotice(value: unknown): StoredNotice | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { key, text: words, target } = value as Record<string, unknown>;
  if (!text(key) || typeof words !== 'object' || words === null)
    return undefined;
  if (typeof target !== 'object' || target === null) return undefined;
  const { title, body, staleAt } = words as Record<string, unknown>;
  const { channel, id } = target as Record<string, unknown>;
  if (!text(title) || !text(body) || !text(channel) || !text(id))
    return undefined;
  return {
    key,
    text: { title, body, ...(text(staleAt) ? { staleAt } : {}) },
    target: { channel, id },
  };
}

/**
 * The notices a pause holds back, kept beside the pause in the app's data
 * folder, so a quit or an update while paused loses none (a task reminder
 * is handed out by the host once). Buttons (Join) are not kept.
 */
export class HeldNoticeStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  load(): StoredNotice[] {
    const data = readJsonFile(this.#file, MAX_FILE_CHARS);
    if (!Array.isArray(data)) return [];
    return data
      .slice(-MAX_KEPT)
      .map(parseNotice)
      .filter((notice) => notice !== undefined);
  }

  save(notices: readonly StoredNotice[]): void {
    try {
      writeJsonFile(this.#file, notices.slice(-MAX_KEPT));
    } catch (error) {
      // They still show at the pause's end unless Ariadne quits first.
      console.warn('[notices] could not keep the held notifications', error);
    }
  }
}
