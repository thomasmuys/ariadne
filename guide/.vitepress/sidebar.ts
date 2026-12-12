// The guide's contents, in order. VitePress shows them as the sidebar, and
// the app's built-in Help (apps/desktop/src/help/) as its contents, so this
// file holds plain data and imports nothing.

export interface SidebarItem {
  text: string;
  link: string;
  /**
   * False for a page Help in the app leaves out: one drawn from live data
   * with Vue, which Help can't show, and which the app has a place for.
   */
  help?: false;
}

export interface SidebarGroup {
  text: string;
  link?: string;
  items: SidebarItem[];
}

export const SIDEBAR: SidebarGroup[] = [
  {
    text: 'Get started',
    items: [
      { text: 'Install and update', link: '/start/install' },
      { text: 'First start', link: '/start/first-start' },
      { text: 'Projects', link: '/start/projects' },
    ],
  },
  {
    text: 'Use Ariadne',
    items: [
      { text: 'Home, Today and quick capture', link: '/use/home' },
      { text: 'Pages', link: '/use/pages' },
      { text: 'Databases', link: '/use/databases' },
      { text: 'Tasks and boards', link: '/use/tasks' },
      { text: 'Search and commands', link: '/use/search' },
      { text: 'Assistant', link: '/use/assistant' },
      { text: 'Needs you', link: '/use/needs-you' },
      { text: 'Agent runs', link: '/use/agent-runs' },
      { text: 'Usage', link: '/use/usage' },
      { text: 'Browser', link: '/use/browser' },
      { text: 'Mail', link: '/use/mail' },
      { text: 'Upcoming', link: '/use/upcoming' },
      { text: 'Calendar', link: '/use/calendar' },
      { text: 'Calendars', link: '/use/calendars' },
      { text: 'Backups and restore', link: '/use/backups' },
    ],
  },
  {
    text: 'Settings',
    link: '/settings/',
    items: [
      { text: 'General', link: '/settings/general' },
      { text: 'AI', link: '/settings/ai' },
      { text: 'Apps', link: '/settings/apps' },
      { text: 'Data', link: '/settings/data' },
      { text: 'Ariadne', link: '/settings/ariadne' },
    ],
  },
  {
    text: 'Reference',
    items: [
      { text: 'Keyboard shortcuts', link: '/reference/shortcuts' },
      { text: 'Connect agents over MCP', link: '/reference/mcp' },
      { text: 'Where your data lives', link: '/reference/data' },
      // The app shows the same list in Settings > What's new.
      { text: "What's new", link: '/reference/whats-new', help: false },
    ],
  },
];
