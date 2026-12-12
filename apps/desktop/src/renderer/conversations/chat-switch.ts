import type { ConnectionId, Project } from '@ariadne/contracts';
import { refreshConversationLinks, type Editor } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import { createArtifacts, type Artifacts } from '../artifacts/artifacts.ts';
import {
  checkConnectionsUnlessRecent,
  connectionSettings,
} from '../connection-checks.ts';
import type { MainViews, MainViewSpec } from '../main-view.ts';
import { followProjectAi, projectAi, type ProjectAi } from '../project-ai.ts';
import type { ShortcutsView } from '../shortcuts.ts';
import { promptLibrary } from './prompt-library.ts';
import {
  createAssistantPanel,
  type OpenPage,
  type AssistantPanel,
} from './assistant-panel.ts';
import type { Command } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import type { LastAnswer } from './parts/pane.ts';
import type { SaveToPageOptions } from './parts/save-to-page.ts';
import { LISTING_TOOLS } from './parts/composer.ts';
import {
  createConversationLinks,
  type ConversationLinks,
} from './conversation-links.ts';
import {
  createConversationsView,
  type ConversationTarget,
  type ConversationsView,
  type ConversationsViewOptions,
} from './conversations-view.ts';
import { onFindKey } from '../find-key.ts';
import type { ChatProjects } from './state/chat-projects.ts';
import type { ShowNotice } from '../notice.ts';
import { latestAnswer, latestAnswerPer } from '../latest-answer.ts';

export type { ItemTarget } from './state/markdown.ts';

/**
 * The Assistant view's sidebar row, after Search, and its root. The row and
 * Ctrl+J open the side panel beside a page, and the view elsewhere.
 */
const CHAT_VIEW: MainViewSpec = {
  name: 'chat',
  label: 'Assistant',
  icon: 'chat',
  title: 'Ask about the open page or your whole workspace',
  shortcut: 'Ctrl J',
  after: 'open-search',
  region: 'Assistant',
  className: 'view wide',
  needsHost: true,
};

/** A reply's link: an artifact in its viewer, a shared file in its app. */
function linkOpener(
  options: ChatSwitchOptions,
  artifacts: Pick<ReturnType<typeof createArtifacts>, 'open'>,
): ConversationsViewOptions['open'] {
  return (target) => {
    if (target.kind === 'artifact') artifacts.open(target.id);
    else if (target.kind === 'file')
      options.run(
        options.api.openProjectFile({ path: target.id, show: false }),
      );
    else options.open(target);
  };
}

export interface ChatSwitchOptions {
  /** Where the Assistant view registers itself. */
  views: MainViews;
  api: Pick<
    AriadneBridge,
    'call' | 'onHostEvent' | 'openFile' | 'openProjectFile'
  >;
  shortcuts: Pick<ShortcutsView, 'starButton' | 'setCurrent' | 'opened'>;
  /** Opens a page, task or web link from a reply. */
  open(
    target: Exclude<
      Parameters<ConversationsViewOptions['open']>[0],
      { kind: 'artifact' | 'file' }
    >,
  ): void;
  /** The editors whose conversation chips follow renames and deletes. */
  editors(): (Editor | undefined)[];
  /** The side panel's root. */
  panelRoot: HTMLElement;
  /** The page in front, when nothing else shows in its place. */
  pageInFront(): OpenPage | undefined;
  /** Saves pending edits, so a reply reads the latest text. */
  beforeSend(): Promise<unknown>;
  /** Whether the host is connected now. */
  connected(): boolean;
  /**
   * Every project, archived ones too: the chosen one's model is what new
   * conversations start with (Claude Code's default when it has none), and
   * Move to project offers them.
   */
  projects(): readonly Project[];
  /** Opens Settings, on a section or a part of one (`assistant#…`). */
  openSettings(target: string): void;
  /**
   * The page that stays open behind the view, if any, every page (for Save
   * to page under answers) and the notice it says it saved in.
   */
  shell: Pick<
    Shell,
    | 'commands'
    | 'current'
    | 'pages'
    | 'showNotice'
    | 'selectedProject'
    | 'openVersion'
  >;
  run(work: Promise<unknown>): void;
  onError(error: unknown): void;
}

/**
 * The assistant in the main window: the Assistant view with its star, the
 * side panel beside pages, the sidebar row and Ctrl+J that open them,
 * Recent following the conversation the view shows, the conversation titles
 * that link chips in pages show, and the artifacts replies make, which
 * pages embed.
 */
export function createChatSwitch(options: ChatSwitchOptions): {
  view: ConversationsView;
  links: ConversationLinks;
  /** The artifacts replies make, which pages embed. */
  artifacts: Artifacts;
  /** What page editors need for conversation chips and artifact embeds. */
  editorOptions: ConversationLinks['chipOptions'] & Artifacts['editorOptions'];
  /** Shows the Assistant view, on a conversation (at a message) when given. */
  show(target?: ConversationTarget): void;
  hide(): void;
  /** Ctrl+J: the side panel beside a page, the view elsewhere. */
  toggle(): void;
  /** Loads conversation titles again on each new connection. */
  setConnected(connected: boolean): void;
  /** The chosen project, or its model, changed. */
  projectChanged(): void;
} {
  const { shortcuts } = options;
  const openConnection = (id: ConnectionId) =>
    options.openSettings(connectionSettings(id));
  const artifacts = createArtifacts(options);
  const shared = projectOptions(options);
  const openFile = (file: { id: string; name: string }) =>
    options.run(options.api.openFile(file));
  const open = linkOpener(options, artifacts);
  const chatSwitch = options.views.add(
    CHAT_VIEW,
    (root) =>
      createConversationsView({
        root,
        api: options.api,
        open,
        star: shortcuts.starButton('conversation'),
        openArtifacts: () => artifacts.browse(),
        openConnection,
        openFile,
        openVersion: options.shell.openVersion,
        // One conversation on screen at a time: the view takes the panel's.
        onOpen: () => panel.hide(),
        ...shared,
        saveTo: saveToPage(options),
        onShown: (id) => {
          shortcuts.setCurrent(id ? { kind: 'conversation', id } : undefined);
          if (id) shortcuts.opened({ kind: 'conversation', id });
        },
        onError: options.onError,
      }),
    {
      afterHide: () => {
        // The page behind is current again in Recent and Favourites.
        const page = currentPage(options);
        shortcuts.setCurrent(page ? { kind: 'page', id: page } : undefined);
      },
      rowClick: () => toggle(),
    },
  );
  const { view } = chatSwitch;
  const panel = createAssistantPanel({
    root: options.panelRoot,
    api: options.api,
    open,
    page: options.pageInFront,
    beforeSend: options.beforeSend,
    ...shared,
    saveTo: saveToPage(options),
    openFullScreen(id, draft) {
      chatSwitch.show(id);
      if (id) view.carryDraft(draft);
      else view.startNew(draft);
    },
    openConnection,
    openFile,
    openVersion: options.shell.openVersion,
    onError: options.onError,
  });

  /** Beside a page the panel, anywhere else the full view. */
  function toggle(): void {
    if (!options.connected()) return;
    loadModels();
    if (view.visible) chatSwitch.hide();
    else if (panel.visible || options.pageInFront()) panel.toggle();
    else chatSwitch.show();
  }
  const links = createConversationLinks({
    api: options.api,
    open: (id) => chatSwitch.show(id),
    redraw: () => {
      for (const editor of options.editors()) {
        if (editor) refreshConversationLinks(editor);
      }
    },
  });
  const projectChanged = followProjects(options, [view, panel]);
  const loadModels = modelLoader(options, [view, panel]);
  const prompts = promptCommands(options, panel);
  options.views.commands.add(...answerCommands(view, panel));
  searchConversations(options, view, () => chatSwitch.show());
  projectChanged();
  let connected = false;
  let everConnected = false;
  return {
    projectChanged,
    view,
    links,
    artifacts,
    editorOptions: { ...links.chipOptions, ...artifacts.editorOptions },
    // The view itself hears of it through the views' own `setConnected`.
    setConnected(value) {
      if (value !== connected) prompts.connect(value);
      artifacts.setConnected(value);
      panel.setConnected(value);
      if (value && !connected) {
        options.run(links.load());
        loadModels();
        // What was streaming into the panel while the host was away.
        if (everConnected) options.run(panel.catchUp());
      }
      everConnected ||= value;
      connected = value;
    },
    show(target) {
      loadModels();
      chatSwitch.show(target);
    },
    hide: () => chatSwitch.hide(),
    toggle,
  };
}

/** The projects the view and the panel know of, and the notice Move to project uses. */
function projectOptions(
  options: Pick<ChatSwitchOptions, 'projects' | 'shell'>,
): { projects: ChatProjects; showNotice: ShowNotice } {
  return {
    projects: {
      chosen: () => chosenAi(options).project,
      all: options.projects,
    },
    showNotice: options.shell.showNotice,
  };
}

/**
 * Tells `panes` that the chosen project or the projects changed: each
 * redraws its list, and starts new conversations with the project's model
 * once that changed (none is Claude Code's default).
 */
function followProjects(
  options: Pick<ChatSwitchOptions, 'projects' | 'shell'>,
  panes: readonly Pick<ConversationsView, 'useDefault' | 'projectsChanged'>[],
): () => void {
  const followAi = followProjectAi(
    () => chosenAi(options),
    (choice) => {
      for (const pane of panes) pane.useDefault(choice ?? undefined);
    },
  );
  return () => {
    followAi();
    for (const pane of panes) pane.projectsChanged();
  };
}

/** The chosen project and its model. */
const chosenAi = ({
  projects,
  shell,
}: Pick<ChatSwitchOptions, 'projects' | 'shell'>): ProjectAi =>
  projectAi(projects(), shell.selectedProject);

const currentPage = ({ shell }: Pick<ChatSwitchOptions, 'shell'>) =>
  shell.current?.id;

/** Save to page under answers: the window's pages, the page behind and the project. */
function saveToPage(options: ChatSwitchOptions): SaveToPageOptions {
  return {
    pages: () => options.shell.pages,
    currentPage: () => currentPage(options),
    project: () => chosenAi(options).project?.id,
    showNotice: options.shell.showNotice,
  };
}

/**
 * Ctrl+K's Search conversations, which shows the Assistant view with its
 * search box ready, and Ctrl+F in the view, which goes to that box.
 */
function searchConversations(
  options: Pick<ChatSwitchOptions, 'connected' | 'views'>,
  view: Pick<ConversationsView, 'visible' | 'focusSearch'>,
  show: () => void,
): void {
  options.views.commands.add({
    id: 'assistant.search',
    title: 'Search conversations',
    keywords: ['assistant', 'chat', 'find', 'past', 'history', 'answer'],
    enabled: options.connected,
    run: () => {
      show();
      view.focusSearch();
    },
  });
  onFindKey(
    () => view.visible,
    () => view.focusSearch(),
  );
}

/**
 * Ctrl+K's Edit last question and Ask again, on the conversation on
 * screen (the Assistant view's or the side panel's).
 */
function answerCommands(
  ...panes: { readonly visible: boolean; readonly answers: LastAnswer }[]
): Command[] {
  const shown = () => panes.find((pane) => pane.visible)?.answers;
  const can = () => shown()?.canChange() ?? false;
  return [
    {
      id: 'assistant.editLast',
      title: 'Edit your last question',
      keywords: ['assistant', 'change', 'chat'],
      enabled: can,
      run: () => void shown()?.editLast(),
    },
    {
      id: 'assistant.retry',
      title: 'Ask the last question again',
      keywords: ['assistant', 'retry', 'regenerate', 'answer', 'chat'],
      enabled: can,
      run: () => void shown()?.retryLast(),
    },
    {
      id: 'assistant.moveToProject',
      title: 'Move this conversation to another project',
      keywords: ['assistant', 'chat', 'conversation', 'project', 'move'],
      enabled: () => shown()?.canMove() ?? false,
      run: () => void shown()?.moveToProject(),
    },
    {
      id: 'assistant.saveLast',
      title: 'Save the last answer to a page',
      keywords: ['assistant', 'chat', 'answer', 'page', 'copy', 'keep'],
      enabled: () => shown()?.canSave() ?? false,
      run: () => void shown()?.saveLast(),
    },
  ];
}

/**
 * Loads the models the local server, Codex and Copilot CLI list into
 * `targets`, and
 * checks every connection, as they are when the assistant opens. Each list
 * keeps only its newest answer; the pickers hear of the check themselves.
 */
function modelLoader(
  options: Pick<ChatSwitchOptions, 'api' | 'run'>,
  targets: readonly Pick<
    ConversationsView,
    'setLocalModels' | 'setToolModels'
  >[],
): () => void {
  const local = latestAnswer();
  const listings = latestAnswerPer<(typeof LISTING_TOOLS)[number]>();
  return () => {
    options.run(checkConnectionsUnlessRecent(options.api));
    const localAsked = local.ask();
    options.run(
      options.api.call('ai.localServer').then(({ models }) => {
        if (localAsked.stale()) return;
        for (const target of targets) target.setLocalModels(models);
      }),
    );
    for (const tool of LISTING_TOOLS) {
      const asked = listings.ask(tool);
      options.run(
        options.api
          .call('runs.models', { harness: tool })
          .then(({ models }) => {
            if (asked.stale()) return;
            for (const target of targets) target.setToolModels(tool, models);
          }),
      );
    }
  };
}

/** The palette looks up a prompt again when picked. A change in another
 * window must not run different words under the name the user chose. */
function promptCommands(options: ChatSwitchOptions, panel: AssistantPanel) {
  const prompts = promptLibrary(options.api);
  prompts.showNotice = options.shell.showNotice;
  options.shell.commands.addSource(() => {
    if (!options.connected() || !options.pageInFront() || prompts.status)
      return [];
    return prompts.items.map((prompt) => ({
      id: `assistant.prompt.${prompt.id}.${prompt.revision}`,
      title: `Run prompt on this page: ${prompt.name}`,
      keywords: ['assistant', 'saved', 'selection'],
      run() {
        if (
          !options.pageInFront() ||
          !prompts.items.some((p) => p.revision === prompt.revision)
        )
          return;
        panel.runPrompt(prompt, chosenAi(options).choice ?? undefined);
      },
    }));
  });
  return prompts;
}
