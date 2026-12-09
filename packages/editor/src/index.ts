import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Editor, type Range } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import Collaboration from '@tiptap/extension-collaboration';
import StarterKit from '@tiptap/starter-kit';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  yUndoPluginKey,
} from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { BlockHandle } from './block-handle.ts';
import { Callout } from './callout.ts';
import { CommentMark } from './comment.ts';
import { CodeBlock } from './code-block.ts';
import { PageImage } from './image.ts';
import { LinkCard, webUrl } from './link-card.ts';
import { PageLink, PageLinkSuggest, type PageLinkMenu } from './page-link.ts';
import {
  applyBlockCommand,
  SLASH_COMMANDS,
  SlashMenu,
  type SlashCommand,
} from './slash-menu.ts';
import type { SuggestMenu } from './suggest.ts';
import {
  TaskMention,
  TaskMentionSuggest,
  type TaskChipInfo,
} from './task-mention.ts';
import { PageTable, TableTools } from './table.ts';
import { Toggle } from './toggle.ts';
import { parseVideoUrl, VideoEmbed } from './video.ts';

/** Name of the Yjs fragment that holds a page's Tiptap content. */
export const PAGE_FRAGMENT = PAGE_CONTENT_FIELD;

/**
 * Origin for edits the AI made to the page. Ctrl+Z undoes them like the
 * user's own; other people's edits stay out of the undo stack.
 */
export const AI_EDIT_ORIGIN = Symbol('ai-edit');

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
  /** Called when an uploaded image could not be inserted. */
  onImageError?: (error: unknown) => void;
  /**
   * Fetches what a link card shows. Without this, pasted links stay links.
   * `image` is a URL from the host's file store, or empty.
   */
  previewLink?: (url: string) => Promise<LinkCardDetails | undefined>;
  /** A page's current title for link chips, or undefined once it is gone. */
  pageTitle?: (id: string) => string | undefined;
  /** Opens a page when its link chip is clicked. */
  openPage?: (id: string) => void;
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
   * Lets the user pick image files for the slash menu's Image, or resolves
   * to none when they cancel. Without it (or `uploadImage`), Image is not
   * offered.
   */
  chooseImages?: () => Promise<File[]>;
  /**
   * Asks for the address the slash menu's Embed shows, or resolves to
   * undefined when the user cancels. Without it, Embed is not offered.
   */
  askEmbedUrl?: () => Promise<string | undefined>;
  /** Shows these comment threads when their passage is clicked. */
  openThreads?: (ids: string[]) => void;
  /**
   * The editor's accessible name, such as "Game design notes, page body".
   * Read again by `refreshEditorLabel`, so it can follow a renamed page.
   */
  label?: () => string;
}

/** The accessible name of a page's editor, after the page's title. */
export function pageBodyLabel(title: string): string {
  return `${title.trim() || 'Untitled'}, page body`;
}

/** Reads the editor's `label` again, after what it names changed. */
export function refreshEditorLabel(editor: Editor): void {
  if (!editor.isDestroyed) editor.setOptions({});
}

/** What a typed or pasted address becomes when embedded, if anything. */
export function embedFor(
  text: string,
):
  | { kind: 'video'; video: NonNullable<ReturnType<typeof parseVideoUrl>> }
  | { kind: 'link'; url: string }
  | undefined {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  const video = parseVideoUrl(trimmed);
  if (video) return { kind: 'video', video };
  const url = webUrl(trimmed);
  return url ? { kind: 'link', url } : undefined;
}

interface SlashActions {
  commands: SlashCommand[];
  image?: (at: number) => Promise<void>;
  embed?: (at: number) => Promise<void>;
}

/** The slash menu's app-backed commands, for each page editor. */
const slashActions = new WeakMap<Editor, SlashActions>();

/** The commands the slash menu offers in this editor. */
export function slashCommands(editor: Editor): SlashCommand[] {
  return slashActions.get(editor)?.commands ?? [];
}

/**
 * Runs the slash menu command the user chose, in place of the typed
 * `/query` at `range`. Image and embed ask the app first and insert where
 * the command was typed, even if the page changed meanwhile.
 */
export function runSlashCommand(
  editor: Editor,
  range: Range,
  id: SlashCommand['id'],
): boolean {
  if (editor.isDestroyed) return false;
  const actions = slashActions.get(editor);
  switch (id) {
    case 'image':
    case 'embed': {
      const action = actions?.[id];
      if (!action) return false;
      editor.chain().focus().deleteRange(range).run();
      void action(range.from);
      return true;
    }
    case 'task':
      // The task menu takes over from here.
      return editor
        .chain()
        .focus()
        .insertContentAt(range, { type: 'text', text: '/task ' })
        .run();
    default:
      return applyBlockCommand(editor, range, id);
  }
}

/** What a link card shows besides its address. */
export interface LinkCardDetails {
  url: string;
  title: string;
  description: string;
  siteName: string;
  image: string;
}

/** The image files in a paste or drop, in order. */
function imageFiles(list: Iterable<File> | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
}

/**
 * True when a paste is just an image. Office apps put a picture of the copied
 * cells or text next to the real content: that paste must stay text.
 */
export function isImageOnlyPaste(data: DataTransfer | null): boolean {
  if (!data || imageFiles(data.files).length === 0) return false;
  if (data.getData('text/plain').trim()) return false;
  const html = data.getData('text/html');
  if (!html) return true;
  // Only an <img> (as browsers add when copying an image) and no other text.
  const text = html
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
  return text === '';
}

/** The web link in a paste that is just one link, if any. */
export function linkOnlyPaste(data: DataTransfer | null): string | undefined {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text)) return undefined;
  return webUrl(text);
}

/** The video in a paste that is just one video link, if any. */
export function videoOnlyPaste(data: DataTransfer | null) {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text)) return undefined;
  return parseVideoUrl(text);
}

/**
 * Creates a Tiptap editor bound to a page's Yjs document. Every edit becomes a
 * Yjs update on `doc`, which the caller sends to the host.
 */
export function createPageEditor({
  element,
  doc,
  uploadImage,
  onImageError = (error) =>
    console.error('[editor] image insert failed', error),
  previewLink,
  pageTitle = () => undefined,
  openPage = () => {},
  linkMenu,
  task = () => undefined,
  taskByKey = () => undefined,
  openTask = () => {},
  tasksReady = () => true,
  taskMenu,
  slashMenu,
  chooseImages,
  askEmbedUrl,
  openThreads = () => {},
  label,
}: PageEditorOptions): Editor {
  const fragment = doc.getXmlFragment(PAGE_FRAGMENT);
  const mapping = () => ySyncPluginKey.getState(editor.state)?.binding?.mapping;
  /** A position that survives edits made meanwhile, here or elsewhere. */
  const remember = (pos: number) => {
    const map = mapping();
    return map
      ? absolutePositionToRelativePosition(pos, fragment, map)
      : undefined;
  };
  const recall = (spot: ReturnType<typeof remember>): number | null => {
    const map = mapping();
    return spot && map
      ? relativePositionToAbsolutePosition(doc, fragment, spot, map)
      : null;
  };

  /**
   * Shows a card for `url` at once, then fills in its title and image when
   * the preview arrives. The card is found again by its Yjs position.
   */
  const insertLinkCard = async (url: string, at: number): Promise<void> => {
    const card = editor.schema.nodes.linkCard!.create({ url });
    const end = insertBlockAt(at, card);
    const spot = remember(end - card.nodeSize);
    const details = await previewLink?.(url);
    if (!details || editor.isDestroyed) return;
    const pos = recall(spot);
    if (pos === null) return;
    const node = editor.state.doc.nodeAt(pos);
    // Deleted or replaced meanwhile: nothing to fill in.
    if (node?.type.name !== 'linkCard' || node.attrs.url !== url) return;
    const fill = editor.state.tr.setNodeMarkup(pos, undefined, {
      url: webUrl(details.url) ?? url,
      title: details.title,
      description: details.description,
      siteName: details.siteName,
      image: details.image,
    });
    // Undo should remove the card, not just empty it.
    editor.view.dispatch(fill.setMeta('addToHistory', false));
  };

  /**
   * Uploads images one by one and inserts each at `at`. The spot is kept as a
   * Yjs position, so edits made meanwhile (typing, undo, another window)
   * can't misplace it, and the user's cursor stays where it is.
   */
  const insertImages = async (files: File[], at: number): Promise<void> => {
    let spot = remember(at);
    for (const file of files) {
      const src = await uploadImage?.(file);
      if (!src || editor.isDestroyed) continue;
      const node = editor.schema.nodes.image!.create({ src, alt: '' });
      const end = insertBlockAt(
        recall(spot) ?? editor.state.doc.content.size,
        node,
      );
      spot = remember(end);
    }
  };

  /** Inserts a block node at or next to `pos`. Returns the position after it. */
  const insertBlockAt = (pos: number, node: PMNode): number => {
    const { state } = editor;
    const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
    // On an empty line, the block takes the line's place.
    if ($pos.parent.isTextblock && $pos.parent.content.size === 0) {
      try {
        const tr = state.tr.replaceWith($pos.before(), $pos.after(), node);
        if (tr.docChanged && tr.doc.nodeAt($pos.before())?.eq(node)) {
          // The cursor was on that line: move it past the block, so typing
          // goes on below it instead of replacing it.
          const { from } = state.selection;
          if (from >= $pos.before() && from <= $pos.after()) {
            const after = $pos.before() + node.nodeSize;
            if (!tr.doc.resolve(after).nodeAfter?.isTextblock) {
              tr.insert(after, state.schema.nodes.paragraph!.create());
            }
            tr.setSelection(TextSelection.create(tr.doc, after + 1));
          }
          editor.view.dispatch(tr);
          return $pos.before() + node.nodeSize;
        }
      } catch {
        // Not allowed there: insert next to the line instead.
      }
    }
    // Otherwise put it before or after the paragraph it lands in.
    let at = $pos.pos;
    if ($pos.parent.isTextblock) {
      at =
        $pos.parentOffset === 0 && $pos.parent.content.size > 0
          ? $pos.before()
          : $pos.after();
    }
    try {
      const tr = state.tr.insert(at, node);
      if (tr.docChanged) {
        editor.view.dispatch(tr);
        return at + node.nodeSize;
      }
    } catch {
      // Not allowed there (an odd nesting): fall through to the end.
    }
    const end = state.doc.content.size;
    editor.view.dispatch(state.tr.insert(end, node));
    return end + node.nodeSize;
  };

  const editor: Editor = new Editor({
    element,
    // Styles live in the app's stylesheet so its CSP can forbid inline styles.
    injectCSS: false,
    extensions: [
      // Yjs keeps its own history, so the starter kit's undo stack is off.
      // Links open on Ctrl+click later; a plain click edits, as in any editor.
      // The code block comes with highlighting from `CodeBlock` below.
      StarterKit.configure({
        undoRedo: false,
        codeBlock: false,
        link: { openOnClick: false },
      }),
      CodeBlock,
      Callout,
      ...Toggle,
      ...PageTable,
      TableTools,
      Collaboration.configure({
        document: doc,
        field: PAGE_FRAGMENT,
        yUndoOptions: { trackedOrigins: [AI_EDIT_ORIGIN] },
      }),
      PageImage,
      VideoEmbed,
      LinkCard,
      PageLink.configure({ pageTitle, openPage }),
      PageLinkSuggest.configure({ menu: linkMenu }),
      TaskMention.configure({ task, taskByKey, openTask, tasksReady }),
      TaskMentionSuggest.configure({ menu: taskMenu }),
      TaskList,
      TaskItem.configure({
        nested: true,
        a11y: {
          checkboxLabel: (node, checked) =>
            `${checked ? 'Done' : 'To do'}: ${node.textContent || 'empty item'}`,
        },
      }),
      SlashMenu.configure({ menu: slashMenu }),
      BlockHandle,
      CommentMark.configure({ openThreads }),
    ],
    editorProps: {
      // A function, so `refreshEditorLabel` can rename the text box.
      attributes: () => {
        const name = label?.().trim();
        return {
          class: 'page-editor',
          spellcheck: 'true',
          ...(name ? { 'aria-label': name } : {}),
        };
      },
      handlePaste: (view, event) => {
        // A pasted YouTube or Vimeo link becomes a player.
        const inCode = view.state.selection.$from.parent.type.spec.code;
        const video = inCode ? undefined : videoOnlyPaste(event.clipboardData);
        if (video) {
          const node = editor.schema.nodes.videoEmbed!.create({
            provider: video.provider,
            videoId: video.id,
            start: video.start,
          });
          insertBlockAt(view.state.selection.from, node);
          return true;
        }
        // A link pasted on an empty line becomes a card; in text it stays a link.
        const { $from, empty } = view.state.selection;
        const onEmptyLine =
          empty && $from.parent.isTextblock && $from.parent.content.size === 0;
        const link = inCode ? undefined : linkOnlyPaste(event.clipboardData);
        if (link && previewLink && onEmptyLine) {
          void insertLinkCard(link, $from.pos).catch(onImageError);
          return true;
        }
        if (!uploadImage || !isImageOnlyPaste(event.clipboardData)) {
          return false;
        }
        const files = imageFiles(event.clipboardData?.files);
        void insertImages(files, view.state.selection.from).catch(onImageError);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = imageFiles(event.dataTransfer?.files);
        if (moved || !uploadImage || files.length === 0) return false;
        event.preventDefault();
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void insertImages(files, at?.pos ?? view.state.selection.from).catch(
          onImageError,
        );
        return true;
      },
    },
  });

  slashActions.set(editor, {
    commands: SLASH_COMMANDS.filter(
      ({ id }) =>
        (id !== 'image' || (!!uploadImage && !!chooseImages)) &&
        (id !== 'embed' || !!askEmbedUrl) &&
        (id !== 'task' || !!taskMenu),
    ),
    image: async (at) => {
      const spot = remember(at);
      const files = imageFiles(await chooseImages?.());
      if (files.length === 0 || editor.isDestroyed) return;
      await insertImages(
        files,
        recall(spot) ?? editor.state.selection.from,
      ).catch(onImageError);
    },
    embed: async (at) => {
      const spot = remember(at);
      const embed = embedFor((await askEmbedUrl?.()) ?? '');
      if (!embed || editor.isDestroyed) return;
      const pos = recall(spot) ?? editor.state.selection.from;
      if (embed.kind === 'video') {
        const { video } = embed;
        insertBlockAt(
          pos,
          editor.schema.nodes.videoEmbed!.create({
            provider: video.provider,
            videoId: video.id,
            start: video.start,
          }),
        );
      } else if (previewLink) {
        await insertLinkCard(embed.url, pos).catch(onImageError);
      } else {
        editor
          .chain()
          .insertContentAt(pos, {
            type: 'text',
            text: embed.url,
            marks: [{ type: 'link', attrs: { href: embed.url } }],
          })
          .run();
      }
    },
  });
  return editor;
}

/**
 * Applies a change the AI made as its own undo step, so Ctrl+Z takes back
 * exactly that change and not the typing before it.
 */
export function applyAiUpdate(
  editor: Editor,
  doc: Y.Doc,
  update: Uint8Array,
): void {
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  Y.applyUpdate(doc, update, AI_EDIT_ORIGIN);
  // The editor may answer with a fix of its own, such as an empty line after
  // a list, which it only writes back on its next change. Write it now, so it
  // joins the same undo step, then start a new step for whatever comes next.
  // Done at once: a keystroke queued behind this would otherwise join it.
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  undo?.stopCapturing();
}

export {
  blockAtY,
  BlockHandle,
  dragRange,
  moveBlock,
  moveBlockTr,
  moveRangeTr,
} from './block-handle.ts';
export {
  dismissSlashMenu,
  findSlashQuery,
  matchSlashCommands,
  openToggleAround,
  SLASH_COMMANDS,
  SlashMenu,
  slashMenuOpen,
  type SlashCommand,
  type SlashCommandId,
} from './slash-menu.ts';
export {
  Callout,
  CALLOUT_KINDS,
  CALLOUT_LOOK,
  calloutKind,
  nextCalloutKind,
  type CalloutKind,
} from './callout.ts';
export { CODE_LANGUAGES, CodeBlock } from './code-block.ts';
export {
  beginComment,
  cancelComment,
  COMMENT_MARK,
  CommentMark,
  commentPending,
  commentRange,
  commitComment,
  removeComment,
  revealComment,
  setCommentThreads,
} from './comment.ts';
export {
  keyLabel,
  PageTable,
  TABLE_ACTIONS,
  tableAt,
  TableTools,
} from './table.ts';
export { Toggle } from './toggle.ts';
export { PageImage } from './image.ts';
export { LinkCard, webUrl } from './link-card.ts';
export {
  dismissLinkMenu,
  findLinkQuery,
  insertPageLink,
  linkMenuOpen,
  PAGE_LINK_NODE,
  PageLink,
  PageLinkSuggest,
  refreshPageLinks,
  type LinkQuery,
  type PageLinkMenu,
} from './page-link.ts';
export type { SuggestMenu, SuggestQuery } from './suggest.ts';
export {
  dismissTaskMenu,
  findTaskQuery,
  followRange,
  insertTaskMention,
  refreshTaskMentions,
  replaceSelectionWithTask,
  selectedTitle,
  TASK_MENTION_NODE,
  TaskMention,
  TaskMentionSuggest,
  taskMenuOpen,
  type TaskChipInfo,
} from './task-mention.ts';
export { embedSrc, parseVideoUrl, VideoEmbed, watchUrl } from './video.ts';
export { fromBase64, toBase64, UpdateBatcher } from './sync.ts';
export type { Editor } from '@tiptap/core';
