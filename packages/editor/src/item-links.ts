import { fileNameOf } from '@ariadne/contracts';
import { ConversationLink } from './conversation-link.ts';
import type { PageEditorOptions } from './editor-options.ts';
import { FileLink } from './file-link.ts';
import { MailLink } from './mail-link.ts';
import { PageLink } from './page-link.ts';
import { RunLink } from './run-link.ts';

/** What the chips that link to pages, conversations, mail, files and runs take. */
export type ItemLinkOptions = Pick<
  PageEditorOptions,
  | 'pageTitle'
  | 'pageIcon'
  | 'openPage'
  | 'conversationTitle'
  | 'openConversation'
  | 'conversationsReady'
  | 'mailSubject'
  | 'openMail'
  | 'mailReady'
  | 'openProjectFile'
  | 'runTitle'
  | 'openRun'
  | 'runsReady'
>;

const unknown = () => undefined;
const nothing = () => {};
const loaded = () => true;

/** The chips in text that link to another item, set up from the editor's options. */
export function itemLinks(options: ItemLinkOptions) {
  return [
    PageLink.configure({
      titleOf: options.pageTitle ?? unknown,
      iconOf: options.pageIcon ?? (() => ''),
      open: options.openPage ?? nothing,
    }),
    ConversationLink.configure({
      titleOf: options.conversationTitle ?? unknown,
      open: options.openConversation ?? nothing,
      ready: options.conversationsReady ?? loaded,
    }),
    MailLink.configure({
      titleOf: options.mailSubject ?? unknown,
      open: options.openMail ?? nothing,
      ready: options.mailReady ?? loaded,
    }),
    RunLink.configure({
      titleOf: options.runTitle ?? unknown,
      open: options.openRun ?? nothing,
      // Without run titles, chips show the title they were linked with.
      ready: options.runsReady ?? (() => false),
    }),
    FileLink.configure({
      // A file's name comes from its path, so a chip never looks gone.
      titleOf: fileNameOf,
      open: options.openProjectFile ?? nothing,
    }),
  ];
}
