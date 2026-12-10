import type { Command, CommandRegistry } from '../commands/registry.ts';

/**
 * The command that takes a guide page's reader to what the page is about:
 * the view it describes or its Settings section. The button shows the
 * command's own title ("Open Tasks", "Open Settings: Backups").
 */
export const PAGE_COMMANDS: Readonly<Record<string, string>> = {
  'start/projects': 'projects.open',
  'use/home': 'view.home',
  'use/tasks': 'tasks.open',
  'use/assistant': 'view.chat',
  'use/agent-runs': 'view.runs',
  'use/browser': 'view.browser',
  'use/mail': 'view.mail',
  'use/calendars': 'settings.calendars',
  'use/backups': 'settings.backups',
  'settings/general': 'settings.appearance',
  'settings/ai': 'settings.assistant',
  'settings/apps': 'settings.browser',
  'settings/data': 'settings.backups',
  'settings/ariadne': 'settings.about',
  'reference/shortcuts': 'shortcuts.show',
  'reference/mcp': 'settings.agents',
};

/** The command a guide page leads to, if it has one that can run now. */
export function pageCommand(
  page: string,
  commands: CommandRegistry,
): Command | undefined {
  const id = PAGE_COMMANDS[page];
  return id === undefined
    ? undefined
    : commands.list().find((command) => command.id === id);
}
