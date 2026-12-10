import { refreshConversationLinks, type Editor } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import type { MainViews, MainViewSpec } from '../main-view.ts';
import { chatModelOf, followProjectAi, type ProjectAi } from '../project-ai.ts';
import type { ShortcutsView } from '../shortcuts.ts';
import {
  createConversationLinks,
  type ConversationLinks,
} from './conversation-links.ts';
import {
  createConversationsView,
  type ConversationsView,
  type ConversationsViewOptions,
} from './conversations-view.ts';

/** The Chat view's sidebar row, after Ask AI, and its root. */
export const CHAT_VIEW: MainViewSpec = {
  name: 'chat',
  label: 'Chat',
  title: 'Ask about your whole workspace; conversations are kept',
  after: 'open-ai',
  region: 'Chat',
  className: 'view wide',
  needsHost: true,
};

export interface ChatSwitchOptions {
  /** Where the Chat view registers itself. */
  views: MainViews;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  shortcuts: Pick<ShortcutsView, 'starButton' | 'setCurrent' | 'opened'>;
  /** Opens a page, task or web link from a reply. */
  open: ConversationsViewOptions['open'];
  /** The editors whose conversation chips follow renames and deletes. */
  editors(): (Editor | undefined)[];
  /** The page that stays open behind the view, if any. */
  currentPage(): string | undefined;
  /**
   * The chosen project and its model. Questions start with that model when
   * it is a Claude one, and with Claude Code's default otherwise.
   */
  projectAi(): ProjectAi;
  run(work: Promise<unknown>): void;
  onError(error: unknown): void;
}

/**
 * The Chat view in the main window: the view itself with its star, the
 * sidebar row that switches to it, Recent following the conversation it
 * shows, and the conversation titles that link chips in pages show.
 */
export function createChatSwitch(options: ChatSwitchOptions): {
  view: ConversationsView;
  links: ConversationLinks;
  /** Shows the Chat view, on conversation `id` when given. */
  show(id?: string): void;
  hide(): void;
  /** Loads conversation titles again on each new connection. */
  setConnected(connected: boolean): void;
  /** The chosen project, or its model, changed. */
  projectChanged(): void;
} {
  const { shortcuts } = options;
  const chatSwitch = options.views.add(
    CHAT_VIEW,
    (root) =>
      createConversationsView({
        root,
        api: options.api,
        open: options.open,
        star: shortcuts.starButton('conversation'),
        onShown: (id) => {
          shortcuts.setCurrent(id ? { kind: 'conversation', id } : undefined);
          if (id) shortcuts.opened({ kind: 'conversation', id });
        },
        onError: options.onError,
      }),
    () => {
      // The page behind is current again in Recent and Favourites.
      const page = options.currentPage();
      shortcuts.setCurrent(page ? { kind: 'page', id: page } : undefined);
    },
  );
  const { view } = chatSwitch;
  const links = createConversationLinks({
    api: options.api,
    open: (id) => chatSwitch.show(id),
    redraw: () => {
      for (const editor of options.editors()) {
        if (editor) refreshConversationLinks(editor);
      }
    },
  });
  const projectChanged = followProjectAi(options.projectAi, (choice) =>
    view.useModel(chatModelOf(choice)),
  );
  projectChanged();
  let connected = false;
  return {
    projectChanged,
    view,
    links,
    // The view itself hears of it through the views' own `setConnected`.
    setConnected(value) {
      if (value && !connected) options.run(links.load());
      connected = value;
    },
    show: (id) => chatSwitch.show(id),
    hide: () => chatSwitch.hide(),
  };
}
