import { FILE_PART_BYTES, MailAttachmentRef } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { safeFileName } from '../browser-tabs/download-files.ts';
import { openCopy, readAll, type OpenFileDeps } from '../files/open.ts';

/** What a window sends to open or save an attachment. */
const AttachmentRequest = MailAttachmentRef.extend({
  /** The name the reader shows, offered when asking where to save. */
  name: z.string().max(1000),
});

/** Part of an attachment as the host reads it: its name, size and bytes there. */
export interface AttachmentPart {
  name: string;
  size: number;
  data: Uint8Array;
}

/** What opening or saving an attachment needs from the host and the computer. */
export interface AttachmentDeps extends Pick<
  OpenFileDeps,
  'write' | 'openPath' | 'showItemInFolder'
> {
  read(
    ref: MailAttachmentRef,
    offset: number,
    length: number,
  ): Promise<AttachmentPart>;
  /** The folder opened copies go to, one subfolder per copy. */
  folder: string;
  /** Asks where to save `name`; undefined when the user cancels. */
  choosePath(name: string): Promise<string | undefined>;
}

/** The attachment's name and bytes, read from the host part by part. */
async function fetchAttachment(
  ref: MailAttachmentRef,
  deps: AttachmentDeps,
): Promise<{ name: string; parts: Uint8Array[] }> {
  let name = '';
  const parts = await readAll(async (offset) => {
    const part = await deps.read(ref, offset, FILE_PART_BYTES);
    name = part.name;
    return part;
  });
  return { name, parts };
}

/**
 * Opens an attachment with the computer's own app: writes a copy under its
 * name to a folder of ours, then opens it, or only shows it in its folder
 * when it would run.
 */
export async function openAttachment(
  request: unknown,
  deps: AttachmentDeps,
): Promise<void> {
  const { id, index } = AttachmentRequest.parse(request);
  const { name, parts } = await fetchAttachment({ id, index }, deps);
  // A folder per copy: two attachments may share a name.
  const path = join(deps.folder, randomUUID(), safeFileName(name));
  await deps.write(path, parts);
  await openCopy(path, name, deps);
}

/**
 * Saves an attachment where the user chooses. Asks first, so nothing is
 * fetched for a cancelled save. Resolves to false when cancelled.
 */
export async function saveAttachment(
  request: unknown,
  deps: AttachmentDeps,
): Promise<boolean> {
  const { id, index, name } = AttachmentRequest.parse(request);
  const path = await deps.choosePath(safeFileName(name));
  if (!path) return false;
  const { parts } = await fetchAttachment({ id, index }, deps);
  await deps.write(path, parts);
  return true;
}
