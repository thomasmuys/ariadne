import { refreshMailLinks, type Editor } from '@ariadne/editor';
import type { Command } from '../commands/registry.ts';
import type { MainViews, MainViewSpec } from '../main-view.ts';
import { lastAiChoice, projectAi } from '../project-ai.ts';
import { SEARCH_MAIL } from '../search-palette.ts';
import { $, type Shell } from '../shell.ts';
import type { ShownItems } from '../shortcuts.ts';
import { createMailLinks, type MailLinks } from './mail-links.ts';
import { FOLDER_COMMANDS, LATER_LISTS } from './folder-list.ts';
import {
  createMailView,
  type MailView,
  type MailViewOptions,
} from './mail-view.ts';
import { createUnreadBadge } from './unread-badge.ts';

const MAIL_VIEW: MainViewSpec = {
  name: 'mail',
  label: 'Mail',
  icon: 'mail',
  title: 'Read your mail',
  region: 'Mail',
  className: 'view wide',
  needsHost: true,
};

/** A link to mail from the assistant: a conversation, or a new mail draft. */
export interface MailTarget {
  kind: 'mail' | 'mail-draft';
  id: string;
}

export const isMailTarget = (target: { kind: string }): target is MailTarget =>
  target.kind === 'mail' || target.kind === 'mail-draft';

export interface MailSwitchOptions {
  views: MainViews;
  shell: Pick<
    Shell,
    | 'api'
    | 'projects'
    | 'selectedProject'
    | 'showTasks'
    | 'showError'
    | 'run'
    | 'commands'
    | 'connected'
    | 'pages'
    | 'refresh'
    | 'leaveForPage'
  >;
  /** The editors whose mail chips follow the inbox. */
  editors(): (Editor | undefined)[];
  /** Told each conversation the view shows, for Recent. */
  recent?: ShownItems;
}

/** What the Mail view needs from the window. */
function viewOptions(
  root: HTMLElement,
  { shell, recent }: MailSwitchOptions,
): MailViewOptions {
  return {
    root,
    api: shell.api,
    openTask: (taskId) => shell.showTasks(taskId),
    pages: () => shell.pages,
    project: () => shell.selectedProject,
    onPageCreated: () => shell.run(shell.refresh()),
    openPage: (id) => shell.leaveForPage(id),
    aiChoice: () =>
      projectAi(shell.projects, shell.selectedProject).choice ??
      lastAiChoice(localStorage),
    onError: (error) => shell.showError(error),
    search: () => void shell.commands.run(SEARCH_MAIL),
    onShown: (id) => recent?.shown(id === undefined ? undefined : String(id)),
  };
}

/** Go to each folder and list, and Unsnooze. */
function goToCommands(
  view: MailView,
  show: () => void,
  connected: () => boolean,
): Command[] {
  return [
    ...FOLDER_COMMANDS.map(([role, name]) => ({
      id: `mail.folder.${role}`,
      title: `Go to ${name}`,
      keywords: ['mail', 'folder', 'open', name.toLowerCase()],
      enabled: () => connected() && view.hasFolder(role),
      run: () => {
        show();
        view.goTo(role);
      },
    })),
    {
      id: 'mail.unsnooze',
      title: 'Unsnooze conversation',
      keywords: ['mail', 'message', 'snooze', 'inbox', 'back'],
      enabled: () => view.canAct() && view.isSnoozed(),
      run: () => view.unsnooze(),
    },
    ...LATER_LISTS.map(({ key, name }) => ({
      id: `mail.list.${key}`,
      title: `Go to ${name}`,
      keywords: ['mail', 'folder', 'open', 'later', name.toLowerCase()],
      enabled: connected,
      run: () => {
        show();
        view.showList(key);
      },
    })),
  ];
}

/**
 * Mail in the main window: the Mail view and its sidebar row with the
 * unread count, and the links to messages that pages hold, which open the
 * view on that message.
 */
export function createMailSwitch(options: MailSwitchOptions): {
  links: MailLinks;
  /** What page editors need for mail chips. */
  editorOptions: MailLinks['chipOptions'];
  /** Loads the inbox for chips again on each new connection. */
  setConnected(connected: boolean): void;
  /** Shows Mail, on a message when given one. */
  open(id?: number): void;
  /** Shows Mail on a conversation or a new mail draft an assistant link names. */
  openTarget(target: MailTarget): void;
} {
  const { views, shell, editors, recent } = options;
  const mailSwitch = views.add(
    MAIL_VIEW,
    (root) => createMailView(viewOptions(root, options)),
    { afterHide: () => recent?.hidden() },
  );
  const view = mailSwitch.view;
  createUnreadBadge($(`#open-${MAIL_VIEW.name}`), shell.api);
  shell.commands.add(
    ...(
      [
        ['archive', 'Archive conversation', ['mail', 'message', 'done']],
        [
          'trash',
          'Delete conversation',
          ['mail', 'message', 'trash', 'remove'],
        ],
        ['unread', 'Mark conversation unread', ['mail', 'message', 'new']],
        [
          'snooze',
          'Snooze conversation…',
          ['mail', 'message', 'later', 'remind', 'hide', 'defer'],
        ],
        [
          'move',
          'Move conversation to folder…',
          ['mail', 'message', 'folder', 'file', 'label'],
        ],
        [
          'unsubscribe',
          'Unsubscribe from this mail',
          ['mail', 'newsletter', 'list', 'stop', 'marketing', 'spam'],
        ],
      ] as const
    ).map(([act, title, keywords]) => ({
      id: `mail.${act}`,
      title,
      keywords,
      enabled: () => view.canAct(act),
      run: () => view.act(act),
    })),
    ...(
      [
        ['reply', 'Reply', ['mail', 'message', 'answer', 'respond']],
        [
          'replyAll',
          'Reply all',
          ['mail', 'message', 'answer', 'everyone', 'cc'],
        ],
        ['forward', 'Forward', ['mail', 'message', 'send', 'share', 'fwd']],
      ] as const
    ).map(([kind, title, keywords]) => ({
      id: `mail.${kind}`,
      title,
      keywords,
      enabled: () => view.canAct(),
      run: () => view.answer(kind),
    })),
    ...goToCommands(
      view,
      () => mailSwitch.show(),
      () => shell.connected,
    ),
    {
      id: 'mail.new',
      title: 'New mail',
      letter: 'c',
      keywords: ['mail', 'compose', 'write', 'email', 'send'],
      enabled: () => shell.connected,
      run: () => {
        mailSwitch.show();
        view.compose();
      },
    },
  );
  // A click on a scheduled mail's notification shows where it stands.
  shell.api.onOpenMailList((list) => {
    mailSwitch.show();
    if (list === 'scheduled') view.showList('scheduled');
    else view.goTo('inbox');
  });
  const links = createMailLinks({
    api: shell.api,
    open: (id) => mailSwitch.show(id),
    redraw: () => {
      for (const editor of editors()) {
        if (editor) refreshMailLinks(editor);
      }
    },
    onError: (error) => shell.showError(error),
  });
  let connected = false;
  return {
    links,
    editorOptions: links.chipOptions,
    open: (id) => mailSwitch.show(id),
    openTarget({ kind, id }) {
      if (kind === 'mail') return mailSwitch.show(Number(id));
      mailSwitch.show();
      view.openDraft(id);
    },
    setConnected(value) {
      if (value && !connected) shell.run(links.load());
      connected = value;
    },
  };
}
