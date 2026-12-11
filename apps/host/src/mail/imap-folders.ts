import {
  MAX_MAIL_FOLDER_DEPTH,
  MAX_MAIL_FOLDER_PATH,
  MAX_MAIL_FOLDERS,
  MAX_MAIL_FIELD_CHARS,
  type MailFolderRole,
} from '@ariadne/contracts';
import type { ImapFlow, ListResponse } from 'imapflow';

/** A folder Ariadne looks for: where messages move to, or the Sent folder. */
export type MailFolderKind = 'archive' | 'trash' | 'sent';

/** One of the account's folders as the server lists it. */
export interface ListedFolder {
  path: string;
  name: string;
  role: MailFolderRole | null;
  depth: number;
  selectable: boolean;
  /** Messages and unread ones, when the server said. */
  total: number | undefined;
  unseen: number | undefined;
}

/** Where archived mail goes when the account has no folder marked for it. */
const ARCHIVE_NAME = 'Archive';

/** Gmail's folders, under which All Mail is where archived mail lives. */
const GMAIL_PREFIX = /^\[(?:Gmail|Google Mail)\]\//;

const ROLES: Record<string, MailFolderRole> = {
  '\\Inbox': 'inbox',
  '\\Drafts': 'drafts',
  '\\Sent': 'sent',
  '\\Archive': 'archive',
  '\\Trash': 'trash',
  '\\Junk': 'junk',
};

/**
 * What a listed folder is for. imapflow fills `specialUse` from the
 * server's flags, or from known names such as Deleted Items when the
 * server marks none. Gmail's All Mail is its archive; elsewhere `\All`
 * can be a read-only virtual folder, which stays an ordinary one.
 */
export function roleOf(
  folder: Pick<ListResponse, 'path' | 'specialUse'>,
): MailFolderRole | null {
  if (folder.path.toUpperCase() === 'INBOX') return 'inbox';
  const use = folder.specialUse;
  if (use === '\\All' && GMAIL_PREFIX.test(folder.path)) return 'archive';
  return use ? (ROLES[use] ?? null) : null;
}

/** A count the server gave, or undefined for none or nonsense. */
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/**
 * The account's folders with their counts, in the server's order: at most
 * `MAX_MAIL_FOLDERS`, paths too long to be real left out, names cut short.
 * Only folders whose role is taken once keep it: a second `\Sent` stays
 * an ordinary folder.
 */
export async function listFolders(client: ImapFlow): Promise<ListedFolder[]> {
  // Not `listOnly`: imapflow then skips special uses and counts.
  const listed = await client.list({
    statusQuery: { messages: true, unseen: true },
  });
  const found: ListedFolder[] = [];
  const taken = new Set<MailFolderRole>();
  for (const folder of listed) {
    if (found.length >= MAX_MAIL_FOLDERS) break;
    if (!folder.path || folder.path.length > MAX_MAIL_FOLDER_PATH) continue;
    let role = roleOf(folder);
    if (role && taken.has(role)) role = null;
    if (role) taken.add(role);
    const name = cutName(folder.name || folder.path);
    found.push({
      path: folder.path,
      name: role === 'inbox' ? 'Inbox' : name,
      role,
      depth: Math.min(folder.parent.length, MAX_MAIL_FOLDER_DEPTH),
      selectable: !folder.flags.has('\\Noselect'),
      total: count(folder.status?.messages),
      unseen: count(folder.status?.unseen),
    });
  }
  return found;
}

/**
 * The account's folder for `kind`, by its special use or a known name.
 * An account without an archive gets an `Archive` folder; one without a
 * Trash or a Sent folder gets undefined, since deleting must never erase.
 */
export async function findFolder(
  client: ImapFlow,
  kind: MailFolderKind,
): Promise<string | undefined> {
  const folders = await client.list({});
  const marked = (use: string) =>
    folders.find((folder) => folder.specialUse === use)?.path;
  if (kind === 'trash') return marked('\\Trash');
  if (kind === 'sent') return marked('\\Sent');
  const all = marked('\\All');
  const gmail = all && GMAIL_PREFIX.test(all) ? all : undefined;
  const found = marked('\\Archive') ?? gmail;
  if (found) return found;
  const created = await client.mailboxCreate(ARCHIVE_NAME);
  return created.path;
}

/** A name cut to the longest the contracts take, never through a character. */
function cutName(name: string): string {
  const cut = name.slice(0, MAX_MAIL_FIELD_CHARS);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
