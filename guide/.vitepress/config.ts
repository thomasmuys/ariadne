import { defineConfig } from 'vitepress';
import { SIDEBAR } from './sidebar.ts';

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
    sidebar: SIDEBAR,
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
