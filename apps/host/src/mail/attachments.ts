import {
  attachmentFits,
  MAX_MAIL_ATTACHMENT_BYTES,
  PAGE_CONTENT_FIELD,
  type MailAttachmentRef,
  type StoredFile,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { fileBlock } from '../files/markdown.ts';
import type { FileStore } from '../files/store.ts';
import { editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { Mail } from './mail.ts';
import { parseAttachments, type MailAttachmentFile } from './parse.ts';
import { MailStore } from './store.ts';

/**
 * Most of a message's source fetched for its attachments: one attachment
 * as large as a page can hold, in base64 with its line breaks, plus room
 * for the text around it.
 */
export const MAX_ATTACHMENT_SOURCE_BYTES =
  Math.ceil((MAX_MAIL_ATTACHMENT_BYTES / 57) * 78) + 2_000_000;

/** How long the last message's attachments stay in memory after a read. */
const KEEP_MS = 60_000;

const GONE = 'That message is no longer in the inbox.';

/** One message's attachments, fetched once for several reads. */
interface Kept {
  /** The account, the inbox's UIDVALIDITY and the UID: the message itself. */
  key: string;
  files: Promise<MailAttachmentFile[]>;
}

export interface MailAttachmentsOptions {
  db: WorkspaceDb;
  mail: Mail;
  files: FileStore;
  pages: PageStore;
}

/**
 * The files sent with messages. The reader only lists them; their bytes
 * are fetched from the server when the user opens, saves or adds one to a
 * page, and the last message's stay in memory for a minute, so reading one
 * in parts fetches it once. Nothing is stored unless it goes in a page.
 */
export class MailAttachments {
  readonly #mail: Mail;
  readonly #store: MailStore;
  readonly #files: FileStore;
  readonly #pages: PageStore;
  #kept: Kept | undefined;
  #drop: NodeJS.Timeout | undefined;

  constructor(options: MailAttachmentsOptions) {
    this.#mail = options.mail;
    this.#store = new MailStore(options.db);
    this.#files = options.files;
    this.#pages = options.pages;
  }

  /** Up to `length` bytes of an attachment from `offset`, its name and size. */
  async read(
    ref: MailAttachmentRef,
    offset: number,
    length: number,
  ): Promise<{ name: string; size: number; data: Buffer }> {
    const { name, content } = await this.#attachment(ref);
    return {
      name,
      size: content.length,
      data: content.subarray(offset, offset + length),
    };
  }

  /** Stores an attachment and adds it to the end of a page as a file block. */
  async addToPage(ref: MailAttachmentRef, pageId: string): Promise<StoredFile> {
    // Fail before fetching anything when the page is gone.
    this.#pages.load(pageId);
    const { name, content } = await this.#attachment(ref);
    const stored = this.#files.store(content);
    editPage(this.#pages, pageId, (doc) => {
      const page = doc.getXmlFragment(PAGE_CONTENT_FIELD);
      page.insert(page.length, [fileBlock(stored, name)]);
    });
    return stored;
  }

  /** Forgets the kept attachments: the account went, or the host stops. */
  close(): void {
    clearTimeout(this.#drop);
    this.#kept = undefined;
  }

  async #attachment({
    id,
    index,
  }: MailAttachmentRef): Promise<MailAttachmentFile> {
    const files = await this.#filesOf(id);
    const file = files[index];
    if (!file)
      throw new RpcError(
        'bad_request',
        'That attachment is not in the message.',
      );
    if (!attachmentFits(file.content.length))
      throw new RpcError(
        'bad_request',
        file.content.length === 0
          ? `${file.name} is empty.`
          : `${file.name} is larger than ${MAX_MAIL_ATTACHMENT_BYTES / 1024 / 1024} MB, the most Ariadne fetches.`,
      );
    return file;
  }

  /**
   * The message's attachments, kept or fetched. They stay for a minute
   * after the fetch ends and after each read, never less while a fetch
   * runs: a slow server would otherwise fetch the whole message again for
   * every part.
   */
  #filesOf(id: number): Promise<MailAttachmentFile[]> {
    const row = this.#store.find(id);
    const account = this.#store.account();
    if (!row || !account)
      return Promise.reject(new RpcError('bad_request', GONE));
    const key = [account.host, account.user, account.uidValidity, row.uid].join(
      '\n',
    );
    if (this.#kept?.key === key) {
      this.#keepFor(this.#kept);
      return this.#kept.files;
    }
    clearTimeout(this.#drop);
    const kept: Kept = { key, files: this.#fetch(row.uid, () => kept) };
    this.#kept = kept;
    kept.files.then(
      () => this.#keepFor(kept),
      // A failed fetch is not kept: the next try asks the server again.
      () => {
        if (this.#kept === kept) this.#kept = undefined;
      },
    );
    return kept.files;
  }

  /** Drops `kept` a minute from now, unless something else is kept by then. */
  #keepFor(kept: Kept): void {
    if (this.#kept !== kept) return;
    clearTimeout(this.#drop);
    this.#drop = setTimeout(() => {
      if (this.#kept === kept) this.#kept = undefined;
    }, KEEP_MS);
    this.#drop.unref();
  }

  #fetch(uid: number, kept: () => Kept): Promise<MailAttachmentFile[]> {
    return this.#mail.act(async (session, current) => {
      // One byte more than the cap tells a message that fits from one cut short.
      const source = await session.source(uid, MAX_ATTACHMENT_SOURCE_BYTES + 1);
      if (!source) throw new RpcError('bad_request', GONE);
      if (source.length > MAX_ATTACHMENT_SOURCE_BYTES)
        throw new RpcError(
          'bad_request',
          'This message is too large for Ariadne to fetch its attachments.',
        );
      const files = await parseAttachments(source);
      // Another account's files are never kept, however briefly.
      if (!current()) {
        if (this.#kept === kept()) this.#kept = undefined;
        throw new RpcError('bad_request', 'The mail account changed.');
      }
      return files;
    });
  }
}
