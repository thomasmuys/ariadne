import {
  ARTIFACT_EMBED_NODE,
  FILE_NODE,
  fileKind,
  IMAGE_TYPES,
  MAX_FILE_BYTES,
  PAGE_CONTENT_FIELD,
  TASKS_BLOCK_NODE,
  WEB_EMBED_NODE,
  webUrl,
} from '@ariadne/contracts';
import { Editor, type Range } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import Collaboration from '@tiptap/extension-collaboration';
import Highlight from '@tiptap/extension-highlight';
import StarterKit from '@tiptap/starter-kit';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { ArtifactEmbed } from './artifact.ts';
import { BlockHandle } from './block-handle.ts';
import { Callout } from './callout.ts';
import { CommentMark } from './comment.ts';
import { CodeBlock } from './code-block.ts';
import { PageImage } from './image.ts';
import { LinkCard } from './link-card.ts';
import { itemLinks } from './item-links.ts';
import { PageLinkSuggest } from './page-link.ts';
import {
  applyBlockCommand,
  SLASH_COMMANDS,
  SlashMenu,
  type SlashCommand,
} from './slash-menu.ts';
import { TaskMention, TaskMentionSuggest } from './task-mention.ts';
import { TasksBlock } from './tasks-block.ts';
import { PageTable, TableTools } from './table.ts';
import { Toggle } from './toggle.ts';
import { FileBlock } from './file-block.ts';
import { linkOnlyPaste, pastedFiles, videoOnlyPaste } from './paste.ts';
import { createPlacer } from './placing.ts';
import { parseVideoUrl, VideoEmbed } from './video.ts';
import { WebEmbed } from './web-embed.ts';
import type { PageEditorOptions } from './editor-options.ts';

export type {
  ArchivedFileChoice,
  ChosenArtifact,
  CreatePicker,
  EmbedKind,
  LinkCardDetails,
  PageEditorOptions,
  UploadedFile,
} from './editor-options.ts';

/** Name of the Yjs fragment that holds a page's Tiptap content. */
export const PAGE_FRAGMENT = PAGE_CONTENT_FIELD;

/**
 * Origin for edits the AI made to the page. Ctrl+Z undoes them like the
 * user's own; other people's edits stay out of the undo stack.
 */
export const AI_EDIT_ORIGIN = Symbol('ai-edit');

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
  file?: (at: number) => Promise<void>;
  embed?: (at: number) => Promise<void>;
  web?: (at: number) => Promise<void>;
  artifact?: (at: number) => Promise<void>;
  archived?: (at: number) => Promise<void>;
  tasks?: (range: Range) => boolean;
}

/** The slash menu's commands that the app can carry out with `options`. */
function offeredCommands(options: {
  [K in keyof PageEditorOptions]?: PageEditorOptions[K] | undefined;
}): SlashCommand[] {
  const picks = !!options.chooseFiles;
  const needs: Partial<Record<SlashCommand['id'], boolean>> = {
    image: !!options.uploadImage && picks,
    file: !!options.uploadFile && picks,
    embed: !!options.askEmbedUrl,
    web: !!options.askEmbedUrl,
    artifact: !!options.chooseArtifact,
    archived: !!options.chooseArchivedFile,
    task: !!options.taskMenu,
    tasks: !!options.tasksBlocks,
  };
  return SLASH_COMMANDS.filter(({ id }) => needs[id] ?? true);
}

/** The slash menu's app-backed commands, for each page editor. */
const slashActions = new WeakMap<Editor, SlashActions>();

/** The commands the slash menu offers in this editor. */
export function slashCommands(editor: Editor): SlashCommand[] {
  return slashActions.get(editor)?.commands ?? [];
}

/**
 * Runs the slash menu command the user chose, in place of the typed
 * `/query` at `range`. Image, embed, artifact and archived file ask the app
 * first and insert where the command was typed, even if the page changed
 * meanwhile.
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
    case 'file':
    case 'embed':
    case 'web':
    case 'artifact':
    case 'archived': {
      const action = actions?.[id];
      if (!action) return false;
      editor.chain().focus().deleteRange(range).run();
      void action(range.from);
      return true;
    }
    case 'tasks':
      return actions?.tasks?.(range) ?? false;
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

/**
 * Creates a Tiptap editor bound to a page's Yjs document. Every edit becomes a
 * Yjs update on `doc`, which the caller sends to the host.
 */
export function createPageEditor({
  element,
  doc,
  uploadImage,
  uploadFile,
  openFile,
  onImageError = (error) =>
    console.error('[editor] image insert failed', error),
  previewLink,
  linkMenu,
  task = () => undefined,
  taskByKey = () => undefined,
  openTask = () => {},
  tasksReady = () => true,
  taskMenu,
  slashMenu,
  chooseFiles,
  askEmbedUrl,
  chooseArtifact,
  chooseArchivedFile,
  openWebPage,
  openThreads = () => {},
  artifact = () => undefined,
  artifactsReady = () => true,
  setArtifactNetwork,
  tasksBlocks,
  createPicker,
  label,
  ...links
}: PageEditorOptions): Editor {
  const { remember, recall, insertBlockAt } = createPlacer(() => editor, doc);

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
   * Whether a file goes in as an image: the types pages show as images, and
   * GIFs only when small enough to keep their animation. Anything else
   * (SVG, HEIC, a Photoshop file) is a file block like any other file.
   */
  const isImage = (file: File) =>
    (IMAGE_TYPES as readonly string[]).includes(file.type) &&
    (file.type !== 'image/gif' || file.size <= MAX_FILE_BYTES);
  /** Whether the app takes this file: images and other files apart. */
  const accepted = (file: File) =>
    isImage(file) ? !!uploadImage : !!uploadFile;

  /** The block a dropped, pasted or picked file becomes, once stored. */
  const fileBlock = async (file: File): Promise<PMNode | undefined> => {
    if (isImage(file) && uploadImage) {
      const src = await uploadImage(file);
      return src
        ? editor.schema.nodes.image!.create({ src, alt: '' })
        : undefined;
    }
    const stored = await uploadFile?.(file);
    if (!stored) return undefined;
    // An image that came without its type still shows as an image.
    return fileKind(stored.type) === 'image'
      ? editor.schema.nodes.image!.create({ src: stored.src, alt: '' })
      : editor.schema.nodes[FILE_NODE]!.create({ ...stored, name: file.name });
  };

  /**
   * Uploads files one by one and inserts each at `at`: images as images,
   * anything else as a file block. The spot is kept as a Yjs position, so
   * edits made meanwhile can't misplace it, and the cursor stays put.
   */
  const insertFiles = async (files: File[], at: number): Promise<void> => {
    let spot = remember(at);
    for (const file of files) {
      const node = await fileBlock(file);
      if (!node || editor.isDestroyed) continue;
      const end = insertBlockAt(
        recall(spot) ?? editor.state.doc.content.size,
        node,
      );
      spot = remember(end);
    }
  };

  /** Asks the app for files to put where a slash command was typed. */
  const pickFiles = async (accept: 'image' | 'any', at: number) => {
    const spot = remember(at);
    const files = ((await chooseFiles?.(accept)) ?? []).filter(
      (file) =>
        accepted(file) && (accept === 'any' || file.type.startsWith('image/')),
    );
    if (files.length === 0 || editor.isDestroyed) return;
    await insertFiles(files, recall(spot) ?? editor.state.selection.from).catch(
      onImageError,
    );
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
      Highlight,
      CodeBlock.configure({ createPicker }),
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
      FileBlock.configure({ openFile }),
      VideoEmbed,
      LinkCard,
      ...itemLinks(links),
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
      ArtifactEmbed.configure({
        artifact,
        ready: artifactsReady,
        setNetwork: setArtifactNetwork,
      }),
      TasksBlock.configure({ blocks: tasksBlocks }),
      WebEmbed.configure({ openWebPage, createPicker }),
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
        const files = pastedFiles(event.clipboardData).filter(accepted);
        if (files.length === 0) return false;
        void insertFiles(files, view.state.selection.from).catch(onImageError);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter(accepted);
        if (moved || files.length === 0) return false;
        event.preventDefault();
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void insertFiles(files, at?.pos ?? view.state.selection.from).catch(
          onImageError,
        );
        return true;
      },
    },
  });

  slashActions.set(editor, {
    commands: offeredCommands({
      uploadImage,
      uploadFile,
      chooseFiles,
      askEmbedUrl,
      chooseArtifact,
      chooseArchivedFile,
      taskMenu,
      tasksBlocks,
    }),
    tasks: (range) => {
      if (!tasksBlocks) return false;
      editor.chain().focus().deleteRange(range).run();
      const node = editor.schema.nodes[TASKS_BLOCK_NODE]!.create(
        tasksBlocks.defaults(),
      );
      insertBlockAt(range.from, node);
      return true;
    },
    image: (at) => pickFiles('image', at),
    file: (at) => pickFiles('any', at),
    web: async (at) => {
      const spot = remember(at);
      const url = webUrl((await askEmbedUrl?.('web'))?.trim());
      if (!url || editor.isDestroyed) return;
      const node = editor.schema.nodes[WEB_EMBED_NODE]!.create({ url });
      insertBlockAt(recall(spot) ?? editor.state.selection.from, node);
    },
    artifact: async (at) => {
      const spot = remember(at);
      const chosen = await chooseArtifact?.();
      if (!chosen || editor.isDestroyed) return;
      const node = editor.schema.nodes[ARTIFACT_EMBED_NODE]!.create({
        artifactId: chosen.id,
        title: chosen.title,
      });
      insertBlockAt(recall(spot) ?? editor.state.selection.from, node);
    },
    archived: async (at) => {
      const spot = remember(at);
      const chosen = await chooseArchivedFile?.();
      if (!chosen || editor.isDestroyed) return;
      const { nodes } = editor.schema;
      const node =
        fileKind(chosen.type) === 'image'
          ? nodes.image!.create({ src: chosen.src, alt: '' })
          : nodes[FILE_NODE]!.create({ ...chosen });
      insertBlockAt(recall(spot) ?? editor.state.selection.from, node);
    },
    embed: async (at) => {
      const spot = remember(at);
      const embed = embedFor((await askEmbedUrl?.('embed')) ?? '');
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
/** The highlight mark, which host tests need in the page's schema. */
export { default as Highlight } from '@tiptap/extension-highlight';
export {
  applyLink,
  BLOCK_KINDS,
  blockKind,
  canTurnInto,
  FORMAT_MARKS,
  LINK_KEY,
  linkHref,
  removeLink,
  selectedLink,
  toggleFormat,
  turnInto,
  type BlockKind,
  type FormatMark,
} from './formatting.ts';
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
export { LinkCard } from './link-card.ts';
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
export {
  CONVERSATION_LINK_NODE,
  ConversationLink,
  insertConversationLink,
  refreshConversationLinks,
} from './conversation-link.ts';
export {
  insertMailLink,
  MAIL_LINK_NODE,
  MailLink,
  refreshMailLinks,
} from './mail-link.ts';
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
export { ArtifactEmbed, refreshArtifactEmbeds } from './artifact.ts';
export { WebEmbed } from './web-embed.ts';
export { linkOnlyPaste, pastedFiles, videoOnlyPaste } from './paste.ts';
export { FileBlock } from './file-block.ts';
export { fileTypeLabel } from './file-view.ts';
export {
  TasksBlock,
  type TasksBlocks,
  type TasksBlockView,
} from './tasks-block.ts';
export {
  createArtifactFrame,
  frameHeight,
  type ArtifactFrame,
  type ArtifactInfo,
} from './artifact-frame.ts';
export { fromBase64, toBase64, UpdateBatcher } from './sync.ts';
export type { Editor } from '@tiptap/core';
