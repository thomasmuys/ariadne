import {
  CONVERSATION_LINK_PREFIX,
  ConversationId,
  FILE_LINK_NODE,
  fileLineOf,
  fileNameOf,
  MessageIdHeader,
  messageIdFromLink,
  messageLinkHref,
  PAGE_LINK_PREFIX,
  PageId,
  RUN_LINK_NODE,
  RUN_LINK_PREFIX,
  RunId,
  TASK_LINK_PREFIX,
  TaskId,
} from '@ariadne/contracts';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as Y from 'yjs';
import type { LabelNames } from './tasks-block.ts';

/*
 * Chips inside text, both ways: links to pages, conversations, mail
 * messages and agent runs, and task chips. In Markdown each is a link with an
 * `ariadne:<kind>/<id>` address. A chip that opens a file in a project's
 * folder is a `file:` link.
 */

/** A page's current title, or undefined once it is deleted. */
export type TitleOf = (id: string) => string | undefined;
/** A task's current key and title, or undefined once it is deleted. */
type TaskOf = (id: string) => { key: string; title: string } | undefined;

/** Where chips get the titles they show, and tasks blocks label names. */
export interface Chips {
  titleOf: TitleOf;
  taskOf: TaskOf;
  /** A conversation's current title, or undefined once it is deleted. */
  conversationOf: TitleOf;
  /** A mail message's subject by its Message-ID, or undefined once it is gone. */
  mailOf: TitleOf;
  /** Label names, so a tasks block's link names its label. */
  labels?: LabelNames | undefined;
}

/** Characters that would start Markdown formatting in plain text. */
export function escape(text: string): string {
  return (
    text
      .replace(/([\\`*_~[\]$])/g, '\\$1')
      // `==` would start a highlight; a single `=` (a = b) stays as it is.
      .replace(/=(?==)/g, '\\=')
      // Tags Ariadne reads (toggles, breaks in table cells, the comments
      // around columns) stay text.
      .replace(/<(\/?details\b|br\b|!--)/gi, '\\<$1')
  );
}

/** A chip as a Markdown link, or nothing for any other inline node. */
export function chipMarkdown(node: Y.XmlElement, chips: Chips): string {
  const stored = (name: string) => {
    const value = node.getAttribute(name) as unknown;
    return typeof value === 'string' ? value : '';
  };
  switch (node.nodeName) {
    case 'pageLink': {
      const id = stored('pageId');
      if (!PageId.safeParse(id).success) return '';
      return pageLinkMarkdown(id, chips.titleOf(id) ?? stored('title'));
    }
    case 'conversationLink': {
      const id = stored('conversationId');
      if (!ConversationId.safeParse(id).success) return '';
      const title = chips.conversationOf(id) ?? stored('title');
      return linkMarkdown(CONVERSATION_LINK_PREFIX, id, title);
    }
    case 'mailLink': {
      const id = stored('messageId');
      if (!MessageIdHeader.safeParse(id).success) return '';
      const subject = chips.mailOf(id) ?? stored('title');
      return `[${escape(oneLine(subject))}](${messageLinkHref(id)})`;
    }
    case FILE_LINK_NODE:
      return fileLinkMarkdown(
        stored('path'),
        stored('title'),
        fileLineOf(node.getAttribute('line')),
      );
    case RUN_LINK_NODE:
      return runLinkMarkdown(stored('runId'), stored('title'));
    case 'taskMention': {
      const id = stored('taskId');
      if (!TaskId.safeParse(id).success) return '';
      const task = chips.taskOf(id) ?? {
        key: stored('key'),
        title: stored('title'),
      };
      return taskLinkMarkdown(id, task);
    }
    default:
      return '';
  }
}

/**
 * `[name](file:///…)`: a link to the file agents can follow. A chip that
 * points at a line ends the address with `:42`, the way tools name a line,
 * and the file's name too unless an agent gave the link words of its own.
 * A path that itself ends in `:<digits>` has that colon written as `%3A`,
 * so it never reads back as a line.
 */
function fileLinkMarkdown(
  path: string,
  title: string,
  line: number | undefined,
): string {
  if (!isAbsolute(path)) return '';
  const at = line === undefined ? '' : `:${line}`;
  const own = oneLine(title || fileNameOf(path));
  const name = own === fileNameOf(path) ? own + at : own;
  const href = pathToFileURL(path).href.replace(/:(\d+)$/, '%3A$1');
  return `[${escape(name)}](${href}${at})`;
}

/** `[Title](ariadne:page/<id>)`, on one line: a line break would end it. */
export function pageLinkMarkdown(id: string, title: string): string {
  return linkMarkdown(PAGE_LINK_PREFIX, id, title);
}

/** `[Title](ariadne:conversation/<id>)`, on one line. */
export function conversationLinkMarkdown(id: string, title: string): string {
  return linkMarkdown(CONVERSATION_LINK_PREFIX, id, title);
}

/** `[Title](ariadne:run/<id>)`, or nothing for an id that isn't a run's. */
function runLinkMarkdown(id: string, title: string): string {
  return RunId.safeParse(id).success
    ? linkMarkdown(RUN_LINK_PREFIX, id, title)
    : '';
}

/** `[T-12 Title](ariadne:task/<id>)`, a task chip as agents write it. */
export function taskLinkMarkdown(
  id: string,
  task: { key: string; title: string },
): string {
  const title = oneLine(task.title);
  return linkMarkdown(
    TASK_LINK_PREFIX,
    id,
    task.key ? `${task.key} ${title}` : title,
  );
}

const oneLine = (title: string) =>
  title.replace(/\s+/g, ' ').trim() || 'Untitled';

function linkMarkdown(prefix: string, id: string, title: string): string {
  return `[${escape(oneLine(title))}](${prefix}${id})`;
}

/** The chip a Markdown link to `href` becomes, if it points at an item. */
export function chipFromLink(
  href: string,
  label: string,
): Y.XmlElement | undefined {
  const text = label.replace(/\\(.)/g, '$1');
  const page = linkedId(href, PAGE_LINK_PREFIX, PageId);
  if (page) return chip('pageLink', { pageId: page, title: text });
  const conversation = linkedId(href, CONVERSATION_LINK_PREFIX, ConversationId);
  if (conversation) {
    return chip('conversationLink', {
      conversationId: conversation,
      title: text,
    });
  }
  const run = linkedId(href, RUN_LINK_PREFIX, RunId);
  if (run) return chip(RUN_LINK_NODE, { runId: run, title: text });
  const file = filePath(href);
  if (file) {
    const at = file.line === undefined ? '' : `:${file.line}`;
    return chip(FILE_LINK_NODE, {
      path: file.path,
      // The label repeats the line; the chip shows it after the name.
      title: at && text.endsWith(at) ? text.slice(0, -at.length) : text,
      ...(file.line === undefined ? {} : { line: file.line }),
    });
  }
  const message = messageIdFromLink(href);
  if (message) return chip('mailLink', { messageId: message, title: text });
  const task = linkedId(href, TASK_LINK_PREFIX, TaskId);
  if (!task) return undefined;
  // The label's key and title are kept for a deleted task.
  const match = /^(T-\d+)\s*([\s\S]*)$/.exec(text);
  return chip('taskMention', {
    taskId: task,
    key: match ? match[1]! : '',
    title: match ? match[2]! : text,
  });
}

/**
 * The absolute path in a `file:///` link, and the line after it (`…/a.cs:42`),
 * if it is one. Links without the three slashes (`file:a.md`, a share's
 * `file://server/…`) stay links.
 */
function filePath(
  href: string,
): { path: string; line: number | undefined } | undefined {
  if (!href.startsWith('file:///')) return undefined;
  const at = /:(\d{1,9})$/.exec(href);
  const line = at ? fileLineOf(at[1]) : undefined;
  try {
    const path = fileURLToPath(
      at && line !== undefined ? href.slice(0, at.index) : href,
    );
    return isAbsolute(path) && !path.includes('\0')
      ? { path, line }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The id in an `ariadne:<kind>/<id>` link of one kind, if it is one. */
function linkedId(
  href: string,
  prefix: string,
  schema: { safeParse(id: string): { success: boolean } },
): string | undefined {
  if (!href.startsWith(prefix)) return undefined;
  const id = href.slice(prefix.length);
  return schema.safeParse(id).success ? id : undefined;
}

function chip(
  name: string,
  attributes: Record<string, string | number>,
): Y.XmlElement {
  // Numbers (a file's line) are kept as numbers, as the editor keeps them.
  const element = new Y.XmlElement<Record<string, string | number>>(name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, value);
  }
  return element as Y.XmlElement;
}
