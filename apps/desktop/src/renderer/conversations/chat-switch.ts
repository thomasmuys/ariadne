import { refreshConversationLinks, type Editor } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import { createMainView } from '../main-view.ts';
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

export interface ChatSwitchOptions {
  root: HTMLElement;
  main: HTMLElement;
  /** The sidebar row that opens the Chat view. */
  button: HTMLButtonElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  shortcuts: Pick<ShortcutsView, 'starButton' | 'setCurrent' | 'opened'>;
  /** Opens a page, task or web link from a reply. */
  open: ConversationsViewOptions['open'];
  /** Leaves whatever else shows for the page. */
  showPages(): void;
  beforeShow(): void;
  connected(): boolean;
  /** The editors whose conversation chips follow renames and deletes. */
  editors(): (Editor | undefined)[];
  /** The page that stays open behind the view, if any. */
  currentPage(): string | undefined;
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
} {
  const { shortcuts } = options;
  const view = createConversationsView({
    root: options.root,
    api: options.api,
    open: options.open,
    star: shortcuts.starButton('conversation'),
    onShown: (id) => {
      shortcuts.setCurrent(id ? { kind: 'conversation', id } : undefined);
      if (id) shortcuts.opened({ kind: 'conversation', id });
    },
    onError: options.onError,
  });
  const chatSwitch = createMainView({
    name: 'chat',
    main: options.main,
    button: options.button,
    view,
    showPages: options.showPages,
    beforeShow: options.beforeShow,
    connected: options.connected,
    run: options.run,
  });
  const links = createConversationLinks({
    api: options.api,
    open: (id) => chatSwitch.show(id),
    redraw: () => {
      for (const editor of options.editors()) {
        if (editor) refreshConversationLinks(editor);
      }
    },
  });
  let connected = false;
  return {
    view,
    links,
    setConnected(value) {
      view.setConnected(value);
      if (value && !connected) options.run(links.load());
      connected = value;
    },
    show: (id) => chatSwitch.show(id),
    hide() {
      if (!view.visible) return;
      chatSwitch.hide();
      // The page behind is current again in Recent and Favourites.
      const page = options.currentPage();
      shortcuts.setCurrent(page ? { kind: 'page', id: page } : undefined);
    },
  };
}
