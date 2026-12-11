import type { MailDraft, MailDraftFields } from '@ariadne/contracts';

/** How long after the last key a new mail is kept. */
export const KEEP_AFTER_MS = 800;

/**
 * Keeps a new mail as a draft in the workspace while it is written, so a
 * relaunch loses nothing. Saves go one after another: the first makes the
 * draft, the rest change it.
 */
export interface DraftKeeper {
  /** A key was typed: keep the fields a moment after typing stops. */
  typed(): void;
  /** Keeps the fields now, if they changed. */
  flush(): void;
  /** Keeps the fields now, and resolves once every save landed. */
  settle(): Promise<void>;
  /** The kept draft the fields are, once it was made. */
  id(): string | undefined;
  /** The fields now show kept draft `id`, holding `fields`. */
  follow(id: string, fields: MailDraftFields): void;
  /** The fields are someone else's from now on: a sent or emptied mail. */
  forget(): void;
  /** Throws the draft away, after any save on its way, and forgets it. */
  discard(): void;
}

interface Kept {
  id: string | undefined;
  /** The fields as last sent to be kept, as JSON. */
  saved: string;
}

const EMPTY: MailDraftFields = {
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  text: '',
};

const hasWords = (fields: MailDraftFields) =>
  Object.values(fields).some((value) => value.trim() !== '');

export function createDraftKeeper(options: {
  save(draft: MailDraftFields & { id?: string }): Promise<MailDraft>;
  remove(id: string): Promise<unknown>;
  /** What the fields hold now. */
  typed(): MailDraftFields;
  onError(error: unknown): void;
}): DraftKeeper {
  const fresh = (): Kept => ({ id: undefined, saved: JSON.stringify(EMPTY) });
  let kept = fresh();
  let saves: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  function save(): void {
    stopTimer();
    // Each save writes into the draft it began with, even after a forget.
    const into = kept;
    const fields = options.typed();
    const json = JSON.stringify(fields);
    if (json === into.saved) return;
    if (into.id === undefined && !hasWords(fields)) return;
    into.saved = json;
    saves = saves.then(async () => {
      try {
        const draft = await options.save(
          into.id === undefined ? fields : { ...fields, id: into.id },
        );
        into.id = draft.id;
      } catch (error) {
        // Tried again with the next change.
        into.saved = '';
        if (into === kept) options.onError(error);
      }
    });
  }

  return {
    typed() {
      stopTimer();
      timer = setTimeout(save, KEEP_AFTER_MS);
    },
    flush: save,
    settle() {
      save();
      return saves;
    },
    id: () => kept.id,
    follow(id, fields) {
      stopTimer();
      kept = { id, saved: JSON.stringify(fields) };
    },
    forget() {
      stopTimer();
      kept = fresh();
    },
    discard() {
      stopTimer();
      const gone = kept;
      kept = fresh();
      saves = saves.then(async () => {
        if (gone.id === undefined) return;
        try {
          await options.remove(gone.id);
        } catch (error) {
          options.onError(error);
        }
      });
    },
  };
}
