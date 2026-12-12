import type {
  AssistantChoice,
  ConnectionId,
  RunModel,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { ListingTool } from './parts/composer.ts';
import type { ConversationStar } from './parts/conversation-head.ts';
import { createChatLayout } from './parts/layout.ts';
import { createConversationPane, type LastAnswer } from './parts/pane.ts';
import type { LinkTarget } from './state/markdown.ts';
import type { ChatProjects } from './state/chat-projects.ts';
import type { ShowNotice } from '../notice.ts';
import type { SaveToPageOptions } from './parts/save-to-page.ts';
import type { OpenVersion } from '../project-instructions/told-text.ts';

export interface ConversationsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'copyText'>;
  /** Opens a page, a task or a web link from a reply. */
  open(target: Exclude<LinkTarget, { kind: 'conversation' }>): void;
  /** Stars the open conversation into Favourites. */
  star?: ConversationStar;
  /** Lists every artifact replies made. */
  openArtifacts(): void;
  /** Shows connection `id`'s row in Settings, where its problem is fixed. */
  openConnection(id: ConnectionId): void;
  /** Opens an attached file with the computer's own app. */
  openFile?(file: { id: string; name: string }): void;
  /** Opens a page a reply was told at that version. */
  openVersion?: OpenVersion;
  /**
   * The saved conversation the view shows, each time that changes while
   * it is visible: undefined for a new one not asked in yet.
   */
  onShown?(id: string | undefined): void;
  /** Runs as the view comes on screen. */
  onOpen?(): void;
  /**
   * The chosen project, whose conversations the list shows first and where
   * new ones start, and every project, for Move to project.
   */
  projects?: ChatProjects;
  /** Says what Move to project did, with Undo. */
  showNotice?: ShowNotice;
  /** Save to page under answers. */
  saveTo?: SaveToPageOptions;
  onError(error: unknown): void;
}

/** A conversation to show: its id, or its id and a message to scroll to. */
export type ConversationTarget =
  string | { id: string; messageId?: number | undefined };

export interface ConversationsView {
  readonly visible: boolean;
  /** Edit and Retry on the last question, for their commands. */
  readonly answers: LastAnswer;
  /**
   * Shows the view on a conversation, at one of its messages when given,
   * or on the last one open.
   */
  show(target?: ConversationTarget): Promise<void>;
  /** Puts the keyboard in the box that searches conversations. */
  focusSearch(): void;
  hide(): void;
  setConnected(connected: boolean): void;
  /** Loads again what changed while the host was away. */
  catchUp(): Promise<void>;
  /** Who answers in conversations that have not asked anyone yet. */
  useDefault(choice: AssistantChoice | undefined): void;
  /** The models the local server lists. */
  setLocalModels(models: readonly string[]): void;
  /** The models Codex or Copilot CLI lists. */
  setToolModels(tool: ListingTool, models: readonly RunModel[]): void;
  /** Shows a new conversation, with `draft` in its question box. */
  startNew(draft: string): void;
  /** Puts `draft` in the question box, unless something is typed there. */
  carryDraft(draft: string): void;
  /** The chosen project or the projects changed: redraws the list and header. */
  projectsChanged(): void;
}

/**
 * The Assistant view: saved conversations with the assistant about the
 * whole workspace, full screen. The host answers and keeps them; this view
 * only asks, and follows replies through host events.
 */
export function createConversationsView({
  root,
  api,
  open,
  star,
  onShown = () => {},
  onOpen,
  projects,
  showNotice,
  saveTo,
  onError,
  openArtifacts,
  openConnection,
  openFile,
  openVersion,
}: ConversationsViewOptions): ConversationsView {
  let visible = false;
  const shown = reporter(onShown);
  const pane = createConversationPane({
    api,
    open,
    star,
    askLabel: 'Ask about your workspace',
    openConnection,
    openFile,
    openVersion,
    visible: () => visible,
    renderList: (list, openId) => layout.listPane.render(list, openId),
    onRender: (id) => shown.report(id),
    projects,
    showNotice,
    saveTo,
    onError,
  });
  const layout = createChatLayout(root, {
    api,
    visible: () => visible,
    pane,
    projects,
    openArtifacts,
    openMemory: () => pane.openMemory(),
  });

  return {
    answers: pane,
    get visible() {
      return visible;
    },
    async show(target) {
      const { id, messageId } =
        typeof target === 'string' ? { id: target } : (target ?? {});
      const wasVisible = visible;
      if (!wasVisible) onOpen?.();
      visible = true;
      root.hidden = false;
      if (!wasVisible) layout.heading.focus();
      // A message found by search takes the keyboard once it shows.
      if (id) pane.select(id, messageId);
      pane.render();
      await Promise.all([
        pane.loadList(),
        id ? undefined : pane.loadMessages(),
      ]);
      // Unless the keyboard went elsewhere meanwhile (the search box).
      const active = document.activeElement;
      if (
        !wasVisible &&
        pane.openId === undefined &&
        (active === layout.heading || !root.contains(active))
      )
        pane.composer.input.focus();
    },
    focusSearch: () => layout.listPane.focusSearch(),
    hide() {
      // Answers on their way belong to a view nobody looks at now.
      if (visible) pane.leave();
      layout.listPane.leave();
      visible = false;
      shown.report(undefined, { quiet: true });
      root.hidden = true;
    },
    setConnected: (value) => pane.setConnected(value),
    useDefault: (choice) => pane.useDefault(choice),
    setLocalModels: (models) => pane.composer.setLocalModels(models),
    setToolModels: (tool, models) => pane.composer.setToolModels(tool, models),
    catchUp: () => pane.catchUp(),
    startNew(draft) {
      pane.startNew();
      pane.composer.input.value = draft;
      pane.composer.input.focus();
    },
    carryDraft(draft) {
      const { input } = pane.composer;
      if (draft && !input.value.trim()) input.value = draft;
    },
    projectsChanged: () => pane.projectsChanged(),
  };
}

/** Tells `onShown` about each change of the conversation shown, once. */
function reporter(onShown: (id: string | undefined) => void) {
  let reported: string | undefined;
  return {
    report(id: string | undefined, { quiet = false } = {}) {
      if (id === reported) return;
      reported = id;
      if (!quiet) onShown(id);
    },
  };
}
