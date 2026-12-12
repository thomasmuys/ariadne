import {
  MAX_SELECTION_CHARS,
  PROMPT_CURSOR,
  type AssistantPrompt,
  type AssistantChoice,
  type ConnectionId,
  type ConversationPage,
  type RunModel,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createPanelHead } from '../view-head.ts';
import { promptLibrary } from './prompt-library.ts';
import type { ListingTool } from './parts/composer.ts';
import { createListPane } from './parts/list-pane.ts';
import type { SaveToPageOptions } from './parts/save-to-page.ts';
import {
  createConversationPane,
  type ConversationPane,
  type LastAnswer,
} from './parts/pane.ts';
import type { LinkTarget } from './state/markdown.ts';
import type { ChatProjects } from './state/chat-projects.ts';
import type { ShowNotice } from '../notice.ts';
import type { OpenVersion } from '../project-instructions/told-text.ts';

/** The page open in front, as the side panel offers it to a question. */
export interface OpenPage {
  id: string;
  /** As typed, which may not be saved yet. */
  title: string;
  /** Text the user has selected on it, if any. */
  selection?: string | undefined;
}

export interface AssistantPanelOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page, task, artifact or web link from a reply. */
  open(target: Exclude<LinkTarget, { kind: 'conversation' }>): void;
  /** The page open in front, if any. */
  page(): OpenPage | undefined;
  /** Saves pending edits, so the reply reads the latest text. */
  beforeSend(): Promise<unknown>;
  /**
   * Shows conversation `id` in the Assistant view, or a new one when
   * undefined, with `draft`, what was typed in the panel.
   */
  openFullScreen(id: string | undefined, draft: string): void;
  /** Shows connection `id`'s row in Settings, where its problem is fixed. */
  openConnection(id: ConnectionId): void;
  /** Opens an attached file with the computer's own app. */
  openFile?(file: { id: string; name: string }): void;
  /**
   * The chosen project, whose conversations the list shows first and where
   * new ones start, and every project, for Move to project.
   */
  projects?: ChatProjects;
  /** Says what Move to project did, with Undo. */
  showNotice?: ShowNotice;
  /** Save to page under answers. */
  saveTo?: SaveToPageOptions;
  /** Opens a page a reply was told at that version. */
  openVersion?: OpenVersion;
  onError(error: unknown): void;
}

export interface AssistantPanel {
  readonly visible: boolean;
  /** Edit and Retry on the last question, for their commands. */
  readonly answers: LastAnswer;
  runPrompt(
    prompt: AssistantPrompt,
    fallback: AssistantChoice | undefined,
  ): void;
  show(): void;
  hide(): void;
  toggle(): void;
  setConnected(connected: boolean): void;
  catchUp(): Promise<void>;
  /** Who answers in conversations that have not asked anyone yet. */
  useDefault(choice: AssistantChoice | undefined): void;
  /** The chosen project or the projects changed: redraws the list and header. */
  projectsChanged(): void;
  /** The models the local server lists. */
  setLocalModels(models: readonly string[]): void;
  /** The models Codex or Copilot CLI lists. */
  setToolModels(tool: ListingTool, models: readonly RunModel[]): void;
}

/**
 * The assistant in the side panel, beside a page: the same conversations
 * as the Assistant view, with the open page sent along with each question
 * unless the user turns that off. Full screen opens the same conversation
 * in the Assistant view.
 */
export function createAssistantPanel(
  options: AssistantPanelOptions,
): AssistantPanel {
  const { root, api, onError } = options;
  root.replaceChildren();
  const head = createPanelHead(root, 'Assistant', 'Close assistant', hide);
  const about = createPageToggle(options.page);
  // Opening links and files, projects and Save to page as the options say.
  const pane = createConversationPane({
    ...options,
    aboutPage: () => about.ask(options.beforeSend),
    askLabel: 'Ask the assistant',
    visible: () => !root.hidden,
    renderList: (list, openId) => listPane.render(list, openId),
  });
  promptLibrary(api).models = pane.composer.choices;
  const listButton = listToggle(() => showList(!listOpen));
  const listPane = createListPane({
    area: root,
    api,
    visible: () => !root.hidden && listOpen,
    projects: options.projects,
    select: (id, messageId) => {
      showList(false);
      pane.composer.input.focus();
      pane.select(id, messageId);
    },
  });
  const list = listPane.element;
  list.hidden = true;
  const toolbar = panelToolbar(pane, listButton, {
    closeList: () => showList(false),
    hide,
    openFullScreen: options.openFullScreen,
  });
  root.append(head.element, toolbar, list, about.element, pane.element);

  let listOpen = false;

  function showList(open: boolean): void {
    if (open === listOpen) return;
    listOpen = open;
    void (open ? listPane.resume() : listPane.leave());
    list.hidden = !open;
    listButton.setAttribute('aria-expanded', String(open));
  }

  // The page in front changes while the panel stays open.
  root.addEventListener('focusin', () => about.render());
  root.addEventListener('pointerenter', () => about.render());
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing)
      return;
    event.preventDefault();
    if (listOpen) {
      showList(false);
      listButton.focus();
    } else hide();
  });

  let returnFocus: HTMLElement | undefined;

  function show(): void {
    if (!root.hidden) return;
    const active = document.activeElement;
    returnFocus =
      active instanceof HTMLElement && active !== document.body
        ? active
        : undefined;
    root.hidden = false;
    document.body.classList.add('ai-open');
    about.render();
    pane.render();
    pane.composer.input.focus();
    const loads = [pane.loadList(), pane.loadMessages()];
    void Promise.all(loads).catch(onError);
  }

  function hide(): void {
    if (root.hidden) return;
    const hadFocus = root.contains(document.activeElement);
    root.hidden = true;
    pane.leave();
    showList(false);
    document.body.classList.remove('ai-open');
    if (hadFocus && returnFocus?.isConnected) returnFocus.focus();
  }

  return {
    answers: pane,
    runPrompt(prompt, fallback) {
      if (pane.composer.editing !== undefined) {
        options.showNotice?.(
          'Finish editing your question before running a prompt.',
        );
        show();
        return;
      }
      show();
      showList(false);
      pane.startNew();
      const ai = prompt.ai ?? fallback;
      if (ai) pane.composer.useChoice(ai);
      pane.composer.input.focus();
      about.includeOnce();
      pane.sendPrompt(prompt.text.replace(PROMPT_CURSOR, '').trim(), ai);
    },
    get visible() {
      return !root.hidden;
    },
    show,
    hide,
    toggle: () => (root.hidden ? show() : hide()),
    setConnected: (connected) => pane.setConnected(connected),
    catchUp: () => pane.catchUp(),
    useDefault: (choice) => pane.useDefault(choice),
    projectsChanged: () => pane.projectsChanged(),
    setLocalModels: (models) => pane.composer.setLocalModels(models),
    setToolModels: (tool, models) => pane.composer.setToolModels(tool, models),
  };
}

/** Conversations, which shows and hides the list in the panel. */
function listToggle(toggle: () => void): HTMLButtonElement {
  const listButton = button('Conversations', toggle, {
    className: 'quiet small',
  });
  listButton.setAttribute('aria-expanded', 'false');
  return listButton;
}

/**
 * The checkbox that sends the open page along with a question. It names
 * the page, hides when none is open, and stays as the user set it.
 */
function createPageToggle(page: () => OpenPage | undefined) {
  let includeNext = false;
  const checkbox = el('input', { type: 'checkbox', checked: true });
  const name = el('span', { className: 'assistant-page-title' });
  const element = el(
    'label',
    { className: 'assistant-page' },
    checkbox,
    el('span', {}, 'Include the page ', name),
  );

  function render(): void {
    const open = page();
    element.hidden = !open;
    name.textContent = `“${open?.title || 'Untitled'}”`;
  }

  return {
    element,
    render,
    includeOnce: () => {
      includeNext = true;
    },
    /** The page to send with a question, after saving its edits. */
    async ask(
      beforeSend: () => Promise<unknown>,
    ): Promise<ConversationPage | undefined> {
      render();
      // The page as asked about, even if another opens during the save.
      const open = page();
      const include = includeNext || checkbox.checked;
      includeNext = false;
      if (!include || !open) return undefined;
      // A failed save still asks, about the text the host has.
      await beforeSend().catch(() => undefined);
      const selection = open.selection?.slice(0, MAX_SELECTION_CHARS);
      return { id: open.id, ...(selection?.trim() ? { selection } : {}) };
    },
  };
}

function panelToolbar(
  pane: ConversationPane,
  listButton: HTMLElement,
  actions: {
    closeList(): void;
    hide(): void;
    openFullScreen: AssistantPanelOptions['openFullScreen'];
  },
) {
  return el(
    'div',
    { className: 'assistant-toolbar' },
    listButton,
    button(
      'New',
      () => {
        pane.startNew();
        actions.closeList();
        pane.composer.input.focus();
      },
      { className: 'quiet small', title: 'Start a new conversation' },
    ),
    button(
      'Full screen',
      () => {
        // An edit stays here: the view gets what was being typed before it.
        pane.composer.cancelEdit();
        const draft = pane.composer.input.value;
        actions.hide();
        actions.openFullScreen(pane.openId, draft);
      },
      {
        className: 'quiet small',
        title: 'Open this conversation in the Assistant view',
      },
    ),
  );
}
