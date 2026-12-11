import {
  attachmentFits,
  MAX_MAIL_ATTACHMENT_BYTES,
  MAX_MAIL_ATTACHMENTS,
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
import type { MessagePlace } from './imap.ts';
import type { Mail } from './mail.ts';
import { decodePart, listedParts } from './parts.ts';
import { MailStore } from './store.ts';

/**
 * Most bytes fetched for one attachment: one as large as a page can hold,
 * in base64 with its line breaks.
 */
const MAX_PART_BYTES = Math.ceil((MAX_MAIL_ATTACHMENT_BYTES / 57) * 78) + 1_000;

/** How long the last attachment stays in memory after a read. */
const KEEP_MS = 60_000;

const GONE = 'That message is no longer in the inbox.';

/** A file sent with a message, fetched. */
interface AttachmentFile {
  name: string;
  content: Buffer;
}

/** One attachment, fetched once for several reads. */
interface Kept {
  /** The account, the inbox's UIDVALIDITY, the UID and the place in the list. */
  key: string;
  file: Promise<AttachmentFile>;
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
 * page, one MIME part at a time, and the last one stays in memory for a
 * minute, so reading it in parts fetches it once. Nothing is stored unless
 * it goes in a page.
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

  /**
   * Every file a message carries, fetched for a forward: as many bytes as
   * one attachment may have, all together, or none at all.
   */
  all(id: number): Promise<AttachmentFile[]> {
    const row = this.#store.find(id);
    const at = row && this.#store.where(row);
    if (!at) return Promise.reject(new RpcError('bad_request', GONE));
    return this.#mail.act(async (session, current) => {
      const structure = await session.structure(at);
      if (!structure) throw new RpcError('bad_request', GONE);
      const parts = listedParts(structure);
      // The list stops at the most the reader shows: forwarding only those
      // would drop the rest without a word.
      if (parts.length >= MAX_MAIL_ATTACHMENTS)
        throw new RpcError(
          'bad_request',
          `The message has ${MAX_MAIL_ATTACHMENTS} files or more, more than Ariadne forwards.`,
        );
      const files: AttachmentFile[] = [];
      // One part at a time, each bounded by what is left of the budget,
      // so a message whose listed sizes lie can't make the host hold more.
      let left = MAX_PART_BYTES;
      for (const part of parts) {
        if (part.encodedSize > left) throw tooLargeTogether();
        const sections = await session.sections(at, [
          { section: part.section, start: 0, length: left + 1 },
        ]);
        const raw = sections?.get(part.section);
        if (!raw) throw new RpcError('bad_request', GONE);
        if (raw.length > left) throw tooLargeTogether();
        left -= raw.length;
        files.push({
          name: part.name,
          content: decodePart(part.encoding, raw),
        });
      }
      const size = files.reduce((sum, file) => sum + file.content.length, 0);
      if (size > MAX_MAIL_ATTACHMENT_BYTES) throw tooLargeTogether();
      if (!current())
        throw new RpcError('bad_request', 'The mail account changed.');
      return files;
    });
  }

  /** Forgets the kept attachments: the account went, or the host stops. */
  close(): void {
    clearTimeout(this.#drop);
    this.#kept = undefined;
  }

  /**
   * The attachment, kept or fetched. It stays for a minute after the fetch
   * ends and after each read, never less while a fetch runs: a slow server
   * would otherwise fetch it again for every part.
   */
  #attachment({ id, index }: MailAttachmentRef): Promise<AttachmentFile> {
    const row = this.#store.find(id);
    const account = this.#store.account();
    const at = row && this.#store.where(row);
    if (!at || !account)
      return Promise.reject(new RpcError('bad_request', GONE));
    const key = [
      account.host,
      account.user,
      at.box,
      at.uidValidity,
      at.uid,
      index,
    ].join('\n');
    if (this.#kept?.key === key) {
      this.#keepFor(this.#kept);
      return this.#kept.file;
    }
    clearTimeout(this.#drop);
    const kept: Kept = { key, file: this.#fetch(at, index, () => kept) };
    this.#kept = kept;
    kept.file.then(
      () => this.#keepFor(kept),
      // A failed fetch is not kept: the next try asks the server again.
      () => {
        if (this.#kept === kept) this.#kept = undefined;
      },
    );
    return kept.file;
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

  /** Fetches only the attachment's own part, found by its place in the list. */
  #fetch(
    at: MessagePlace,
    index: number,
    kept: () => Kept,
  ): Promise<AttachmentFile> {
    return this.#mail.act(async (session, current) => {
      const structure = await session.structure(at);
      if (!structure) throw new RpcError('bad_request', GONE);
      const part = listedParts(structure)[index];
      if (!part)
        throw new RpcError(
          'bad_request',
          'That attachment is not in the message.',
        );
      if (part.encodedSize > MAX_PART_BYTES) throw tooLarge(part.name);
      // Bounded by the cap, not the size the server listed, which can be
      // missing or wrong: one byte more tells a part that fits from one cut.
      const sections = await session.sections(at, [
        { section: part.section, start: 0, length: MAX_PART_BYTES + 1 },
      ]);
      const raw = sections?.get(part.section);
      if (!raw) throw new RpcError('bad_request', GONE);
      if (raw.length > MAX_PART_BYTES) throw tooLarge(part.name);
      const content = decodePart(part.encoding, raw);
      // Another account's files are never kept, however briefly.
      if (!current()) {
        if (this.#kept === kept()) this.#kept = undefined;
        throw new RpcError('bad_request', 'The mail account changed.');
      }
      if (content.length === 0)
        throw new RpcError('bad_request', `${part.name} is empty.`);
      if (!attachmentFits(content.length)) throw tooLarge(part.name);
      return { name: part.name, content };
    });
  }
}

function tooLargeTogether(): RpcError {
  return new RpcError(
    'bad_request',
    `The message’s files are larger than ${MAX_MAIL_ATTACHMENT_BYTES / 1024 / 1024} MB together, the most Ariadne forwards.`,
  );
}

function tooLarge(name: string): RpcError {
  return new RpcError(
    'bad_request',
    `${name} is larger than ${MAX_MAIL_ATTACHMENT_BYTES / 1024 / 1024} MB, the most Ariadne fetches.`,
  );
}
