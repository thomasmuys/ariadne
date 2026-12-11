import {
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_QUESTION_PICTURE_BYTES,
  seesPictures,
  type AssistantChoice,
  type ConversationMessage,
  type ConversationPage,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import type { FileStore } from '../files/store.ts';
import type { PageStore } from '../pages.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import type { TaskStore } from '../tasks/store.ts';
import {
  attachmentBlock,
  MAX_PICTURES,
  type PromptAttachment,
} from './attachment-prompt.ts';
import {
  earlierFiles,
  keepFileText,
  type EarlierFile,
} from './attachment-rows.ts';
import {
  fileText,
  pictureOf,
  type Attached,
  type Picture,
} from './attachments.ts';
import { promptFor, type AskedPage } from './prompt.ts';

/** What a question is read from. */
export interface QuestionSources {
  db: WorkspaceDb;
  pages: PageStore;
  tasks: TaskStore;
  files?: Pick<FileStore, 'info' | 'read'> | undefined;
  conversationTitle: (id: string) => string | undefined;
}

/** The page a question is about, as it reads now; none once it is gone. */
export function askedPage(
  { pages, tasks, conversationTitle }: QuestionSources,
  { id, selection }: ConversationPage,
): AskedPage | undefined {
  const found = pages.list().find((p) => p.id === id);
  if (!found) return undefined;
  const markdown = storedMarkdown(pages.load(id), {
    pages,
    tasks,
    conversationTitle,
  });
  return { id, title: found.title, markdown, selection };
}

/** A question just stored, with what it is asked with. */
export interface Question {
  question: ConversationMessage;
  /** The conversation before it. */
  history: readonly ConversationMessage[];
  /** The page it was asked beside. */
  page: AskedPage | undefined;
  attached: readonly Attached[];
}

/** What a reply is asked: the prompt, and the pictures that go with it. */
export interface Asking {
  prompt: string;
  pictures: Picture[];
  /** True when a file could not be read, so the stored question changed. */
  changed: boolean;
}

/**
 * The prompt for `question` in conversation `conversationId`, with the
 * conversation so far (`history`), the page it was asked beside and what it
 * carries. Attached PDFs and text files are read now, and their text kept
 * for later questions; one that can't be read is marked left out. Pictures
 * `ai` can see go along, then pictures earlier questions carried, up to
 * `MAX_PICTURES`.
 */
export async function askingFor(
  sources: QuestionSources,
  {
    conversationId,
    question,
    history,
    page,
    attached,
    ai,
    signal,
    onStep,
  }: {
    conversationId: string;
    question: ConversationMessage;
    history: readonly ConversationMessage[];
    page: AskedPage | undefined;
    attached: readonly Attached[];
    ai: AssistantChoice;
    signal: AbortSignal;
    onStep: (step: string) => void;
  },
): Promise<Asking> {
  const { db, files } = sources;
  const items: PromptAttachment[] = [];
  const pictures: Picture[] = [];
  let changed = false;
  for (const { attachment, content } of attached) {
    if (attachment.kind !== 'file') {
      items.push({ attachment, content });
    } else if (attachment.type === 'picture') {
      const picture = attachment.leftOut
        ? undefined
        : pictureOf(files, attachment.id);
      const sent = picture !== undefined && pictures.length < MAX_PICTURES;
      if (sent) pictures.push(picture);
      else if (!attachment.leftOut) {
        // Gone from the files, or one too many: the question says so.
        keepFileText(db, question.id, attachment.id, undefined);
        changed = true;
      }
      items.push({ attachment: { ...attachment, leftOut: !sent } });
    } else {
      onStep(`Reading ${attachment.name}`);
      const read = await fileText(files, attachment, signal);
      // Stopped while reading: the file is fine, so nothing is marked.
      if (signal.aborted) break;
      const problem = 'problem' in read;
      keepFileText(
        db,
        question.id,
        attachment.id,
        problem ? undefined : read.text,
      );
      changed ||= problem;
      items.push({ attachment, read });
    }
  }
  const earlier = earlierFiles(db, conversationId, question.id);
  const sentAgain = seesPictures(ai)
    ? sendAgain(files, earlier, pictures)
    : new Set<string>();
  const block = attachmentBlock(items, earlier, sentAgain);
  return {
    prompt: promptFor(history, question.text, page, block),
    pictures,
    changed,
  };
}

/**
 * Adds to `pictures` those earlier questions carried, newest first, while
 * they fit; answers with the ones added, as `messageId:fileId`.
 */
function sendAgain(
  files: QuestionSources['files'],
  earlier: readonly EarlierFile[],
  pictures: Picture[],
): Set<string> {
  const added = new Set<string>();
  // Base64 takes 4 characters for 3 bytes.
  let room = (MAX_QUESTION_PICTURE_BYTES / 3) * 4;
  for (const picture of pictures) room -= picture.data.length;
  for (const file of earlier) {
    if (file.type !== 'picture' || pictures.length >= MAX_PICTURES) continue;
    const picture = pictureOf(files, file.id);
    if (!picture || picture.data.length > room) continue;
    room -= picture.data.length;
    pictures.push(picture);
    added.add(`${file.messageId}:${file.id}`);
  }
  return added;
}

/** A conversation's messages as text, its latest part when long. */
export function transcript(messages: readonly ConversationMessage[]): string {
  const text = messages
    .filter((message) => message.text)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
    .join('\n\n');
  return text.length > MAX_ATTACHMENT_TEXT_CHARS
    ? `[…earlier messages left out]\n\n${text.slice(-MAX_ATTACHMENT_TEXT_CHARS)}`
    : text;
}
