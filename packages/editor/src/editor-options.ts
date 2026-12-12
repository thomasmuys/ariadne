import type { FileId } from '@ariadne/contracts';
import type * as Y from 'yjs';
import type { ArtifactInfo } from './artifact-frame.ts';
import type { RenderDiagram } from './code-diagram.ts';
import type { PageLinkMenu } from './page-link.ts';
import type { SuggestMenu } from './suggest.ts';
import type { TaskChipInfo } from './task-mention.ts';
import type { TasksBlocks } from './tasks-block.ts';
import type { DatabaseBlocks } from './database-block.ts';

/** A file the host stored for a file block, as `uploadFile` reports it. */
export interface UploadedFile {
  /** The `ariadne-file:` URL the page shows it from. */
  src: string;
  /** Its type, read by the host from its bytes. */
  type: string;
  size: number;
}

/** A stored file the user picked to put back in a page. */
export interface ArchivedFileChoice extends UploadedFile {
  /** The name its block shows. */
  name: string;
}

/** What `createPageEditor` takes. */
export interface PageEditorOptions {
  /** Element the editor renders into. */
  element: HTMLElement;
  /** The page's Yjs document; the editor reads and writes `PAGE_FRAGMENT`. */
  doc: Y.Doc;
  placeholder?: string;
  /**
   * Stores a pasted or dropped image and returns the URL to show it from, or
   * undefined to skip it. Without this, images are not accepted.
   */
  uploadImage?: (file: File) => Promise<string | undefined>;
  /**
   * Stores a pasted or dropped file that is not an image (a PDF, a clip, a
   * zip) and says what the host made of it, or undefined to skip it.
   * Without this, such files are not accepted.
   */
  uploadFile?: (file: File) => Promise<UploadedFile | undefined>;
  /** Opens a file block's file with the computer's own app. */
  openFile?: (file: { id: FileId; name: string }) => void;
  /** Called when an uploaded image or file could not be inserted. */
  onImageError?: (error: unknown) => void;
  /**
   * Fetches what a link card shows. Without this, pasted links stay links.
   * `image` is a URL from the host's file store, or empty.
   */
  previewLink?: (url: string) => Promise<LinkCardDetails | undefined>;
  /** A page's current title for link chips, or undefined once it is gone. */
  pageTitle?: (id: string) => string | undefined;
  /** A page's icon for link chips, or empty for none. */
  pageIcon?: (id: string) => string;
  /** Opens a page when its link chip is clicked. */
  openPage?: (id: string) => void;
  /** A conversation's current title for its chips, or undefined once gone. */
  conversationTitle?: (id: string) => string | undefined;
  /** Opens a conversation when its chip is clicked. */
  openConversation?: (id: string) => void;
  /** False until conversations have loaded, so chips don't look deleted. */
  conversationsReady?: () => boolean;
  /** A mail message's subject by its Message-ID, or undefined once gone. */
  mailSubject?: (messageId: string) => string | undefined;
  /** Opens a message in the Mail view when its chip is clicked. */
  openMail?: (messageId: string) => void;
  /** False until the inbox has loaded, so mail chips don't look gone. */
  mailReady?: () => boolean;
  /** Opens a file in a project's folder when its chip is clicked. */
  openProjectFile?: (path: string) => void;
  /** A run's current title for its chips, or undefined once it is gone. */
  runTitle?: (id: string) => string | undefined;
  /** Opens a run in the Agent runs view when its chip is clicked. */
  openRun?: (id: string) => void;
  /** False until runs have loaded, so run chips don't look deleted. */
  runsReady?: () => boolean;
  /** Shows the pages to link to after `[[`. Without it, `[[` is just text. */
  linkMenu?: PageLinkMenu;
  /** A task as task chips show it, or undefined once it is gone. */
  task?: (id: string) => TaskChipInfo | undefined;
  /** The task with a typed key such as `T-12`; it then becomes a chip. */
  taskByKey?: (key: string) => TaskChipInfo | undefined;
  /** Opens a task when its chip is clicked. */
  openTask?: (id: string) => void;
  /** False until tasks have loaded, so chips don't look deleted meanwhile. */
  tasksReady?: () => boolean;
  /** Shows the tasks to mention after `/task`. Without it, `/task` is text. */
  taskMenu?: SuggestMenu;
  /** Shows the blocks to make after `/`. Without it, `/` is just text. */
  slashMenu?: SuggestMenu;
  /**
   * Lets the user pick files for the slash menu's Image (images only) or
   * File (any file), or resolves to none when they cancel. Without it (or
   * the upload it needs), neither is offered.
   */
  chooseFiles?: (accept: 'image' | 'any') => Promise<File[]>;
  /**
   * Asks for the address the slash menu's Embed (a video or link card) or
   * Web page shows, or resolves to undefined when the user cancels. Without
   * it, neither is offered.
   */
  askEmbedUrl?: (kind: EmbedKind) => Promise<string | undefined>;
  /** Opens a web embed's address in a browser tab. Without it, no button. */
  openWebPage?: (url: string) => void;
  /** Shows these comment threads when their passage is clicked. */
  openThreads?: (ids: string[]) => void;
  /** An embedded artifact as it is now, or undefined once it is deleted. */
  artifact?: (id: string) => ArtifactInfo | undefined;
  /** False until artifacts have loaded, so embeds don't look deleted meanwhile. */
  artifactsReady?: () => boolean;
  /**
   * Lets the user pick an artifact for the slash menu's Artifact, or
   * resolves to undefined when they cancel. Without it, Artifact is not
   * offered.
   */
  chooseArtifact?: () => Promise<ChosenArtifact | undefined>;
  /**
   * Lets the user pick a file from the File archive (stored files no page
   * uses any more) for the slash menu's Archived file, or resolves to
   * undefined when they cancel. Without it, Archived file is not offered.
   */
  chooseArchivedFile?: () => Promise<ArchivedFileChoice | undefined>;
  /** Lets an embedded artifact reach the web, or takes that back. */
  setArtifactNetwork?: (id: string, network: boolean) => void;
  /**
   * Makes the app's dropdown for a block's own menus (a code block's
   * language, a web embed's height). Without it, those menus are left out.
   */
  createPicker?: CreatePicker;
  /**
   * Draws the app's icon for a task chip's status. Without it, chips show
   * a text mark (○ ◐ ✓ ×).
   */
  drawIcon?: DrawIcon;
  /**
   * Draws a code block set to Mermaid as a diagram. Without it, diagrams
   * show as their code.
   */
  renderDiagram?: RenderDiagram;
  /** Draws live task lists in the page. Without it, `/tasks` is not offered. */
  tasksBlocks?: TasksBlocks;
  /**
   * Draws databases and views of them in the page. Without it, `/database`
   * and `/linked view` are not offered.
   */
  databaseBlocks?: DatabaseBlocks;
  /**
   * The editor's accessible name, such as "Game design notes, page body".
   * Read again by `refreshEditorLabel`, so it can follow a renamed page.
   */
  label?: () => string;
}

/** An artifact the user picked to embed, with the title the block keeps. */
export interface ChosenArtifact {
  id: string;
  title: string;
}

/** What the slash menu embeds: a video or link card, or a live web page. */
export type EmbedKind = 'embed' | 'web';

/** What a link card shows besides its address. */
export interface LinkCardDetails {
  url: string;
  title: string;
  description: string;
  siteName: string;
  image: string;
}

/** One choice in a block's menu. */
export interface EditorPickerChoice {
  value: string;
  text: string;
}

/**
 * The app's dropdown as the editor's blocks use it: it reads like a select
 * (`value`, `disabled`, a `change` event) and opens its menu, a
 * `[role="listbox"]`, right after itself.
 */
export interface EditorPicker extends HTMLElement {
  value: string;
  disabled: boolean;
  /** Whether its menu is open. */
  readonly open: boolean;
  setChoices(choices: readonly EditorPickerChoice[]): void;
}

/** The icons the editor asks the app to draw, by the app's icon names. */
export type EditorIcon = 'statusTodo' | 'statusDoing' | 'statusDone' | 'close';

/** Draws an icon, hidden from screen readers (its words are elsewhere). */
export type DrawIcon = (name: EditorIcon) => Element;

/** Makes a picker with these classes (after `picker`) and accessible name. */
export type CreatePicker = (options: {
  className: string;
  label: string;
}) => EditorPicker;
