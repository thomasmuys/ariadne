import { defineConfig } from 'vitepress';

// The user guide, published to GitHub Pages by .github/workflows/guide.yml.
// Every page that describes a view or a setting is kept current by the pull
// request that changes it (AGENTS.md, "Factory").
export default defineConfig({
  title: 'Ariadne',
  description: 'How to install, set up and use Ariadne',
  base: '/ariadne/',
  lang: 'en',
  cleanUrls: true,
  // The folder's README is for people working on the guide, not a page.
  srcExclude: ['README.md'],
  lastUpdated: true,
  // The guide builds in `pnpm check`, where a broken link fails the build.
  ignoreDeadLinks: false,
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/start/install' },
      { text: 'Settings', link: '/settings/' },
      { text: 'Shortcuts', link: '/reference/shortcuts' },
      { text: "What's new", link: '/reference/whats-new' },
      {
        text: 'Releases',
        link: 'https://github.com/thomasmuys/ariadne/releases',
      },
    ],
    sidebar: [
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
          { text: 'Tasks and boards', link: '/use/tasks' },
          { text: 'Search and commands', link: '/use/search' },
          { text: 'Assistant', link: '/use/assistant' },
          { text: 'Agent runs', link: '/use/agent-runs' },
          { text: 'Browser', link: '/use/browser' },
          { text: 'Mail', link: '/use/mail' },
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
          { text: "What's new", link: '/reference/whats-new' },
        ],
      },
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/thomasmuys/ariadne' },
    ],
    editLink: {
      pattern: 'https://github.com/thomasmuys/ariadne/edit/main/guide/:path',
      text: 'Suggest a change to this page',
    },
    search: { provider: 'local' },
    outline: 'deep',
  },
});
