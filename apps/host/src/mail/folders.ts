import {
  MAIL_FOLDER_PAGE,
  MAX_MAIL_FOLDER_MESSAGES,
  folderKey,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { MailFolderStore, type StoredFolder } from './folder-store.ts';
import type { Mail } from './mail.ts';
import { MailStore } from './store.ts';
import { checkFolder } from './sync.ts';

/** How many of a folder's newest messages to keep after this opening. */
export function keepAfter(
  folder: Pick<StoredFolder, 'keep' | 'total'>,
  more: boolean,
): number {
  const now = Math.max(folder.keep, MAIL_FOLDER_PAGE);
  // A page more only while the server holds more than is kept.
  const next = more && folder.total > now ? now + MAIL_FOLDER_PAGE : now;
  return Math.min(next, MAX_MAIL_FOLDER_MESSAGES);
}

/**
 * Browsing the account's folders other than the inbox: reading one from
 * the server when it is opened, a page more of older messages as the list
 * scrolls, with how far it got in the status's `loading`. The inbox has
 * its own check (`Mail.sync`).
 */
export class MailFolderBrowser {
  readonly #mail: Mail;
  readonly #store: MailStore;
  readonly #folders: MailFolderStore;

  constructor({ db, mail }: { db: WorkspaceDb; mail: Mail }) {
    this.#mail = mail;
    this.#store = new MailStore(db);
    this.#folders = new MailFolderStore(db);
  }

  /**
   * Reads folder `id` from the server: new messages in, gone ones out,
   * read flags, and with `more` a page of older ones. Says how many it
   * keeps and how many the server holds.
   */
  async open(
    id: number,
    more = false,
  ): Promise<{ listed: number; total: number }> {
    const asked = this.#folder(id);
    if (asked.role === 'inbox') {
      await this.#mail.sync();
      return { listed: this.#store.uids('inbox').length, total: asked.total };
    }
    return this.#mail.act((session, current) =>
      this.#mail.touching(folderKey(id), async (touched) => {
        // Read again inside the queue: a check may have changed it.
        const folder = this.#folder(id);
        const keep = keepAfter(folder, more);
        try {
          const check = await checkFolder({
            session,
            store: this.#store,
            folder: folder.key,
            box: folder.path,
            max: keep,
            keptValidity: folder.uidValidity,
            progress: (done, of) => {
              if (of > 0 && current())
                this.#mail.loading({ folder: folder.key, done, of });
            },
          });
          // The list stands without them: kept messages keep their state.
          const seen = await session
            .seen(folder.path, check.stillThere)
            .catch((error: unknown) => {
              console.warn('[mail] could not read the read flags', error);
              return new Map<number, boolean>();
            });
          if (!current())
            throw new RpcError('bad_request', 'The mail account changed.');
          this.#folders.setKeep(id, keep);
          this.#folders.applySync({
            id,
            uidValidity: check.uidValidity,
            total: check.total,
            remove: check.remove,
            add: check.add,
            seen,
            touched,
          });
          return {
            listed: this.#store.uids(folder.key).length,
            total: check.total,
          };
        } finally {
          if (current()) this.#mail.loading(undefined);
        }
      }),
    );
  }

  /** A folder that can be opened, or why it can't. */
  #folder(id: number): StoredFolder {
    const folder = this.#folders.find(id);
    if (!folder)
      throw new RpcError(
        'bad_request',
        'That folder is no longer on the mail server.',
      );
    if (!folder.selectable)
      throw new RpcError(
        'bad_request',
        `${folder.name} only holds other folders.`,
      );
    return folder;
  }
}
