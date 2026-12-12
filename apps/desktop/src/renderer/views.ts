import { browserView } from './browser/browser-view.ts';
import { needsYouView } from './needs-you/needs-you-switch.ts';
import { galleryView } from './gallery/gallery-view.ts';
import type { MainViewLinks, MainViewPlugin, MainViews } from './main-view.ts';
import type { Shell } from './shell.ts';
import { upcomingView } from './upcoming/upcoming-switch.ts';
import { usageView } from './usage-view/usage-switch.ts';

/**
 * Whether this is a development build: `build.mjs` sets it false when
 * packaging, so the shipped app leaves the developers' views out.
 */
declare const ARIADNE_DEV_BUILD: boolean;

/**
 * Main-area views that need only the shell, each from its own module. Their
 * sidebar rows follow the built-in ones in this order. A new view adds one
 * line here and its stylesheet to `styles/index.css`.
 */
const VIEW_PLUGINS: readonly MainViewPlugin[] = [
  needsYouView,
  upcomingView,
  browserView,
  usageView,
  ...(ARIADNE_DEV_BUILD ? [galleryView] : []),
];

/** Adds every view plugin to the window's views. */
export function mountViewPlugins(
  views: Pick<MainViews, 'add'>,
  shell: Shell,
  links: MainViewLinks,
): void {
  for (const plugin of VIEW_PLUGINS)
    views.add(
      plugin.spec,
      (root) => plugin.mount(root, shell, links),
      plugin.row ? { row: plugin.row(shell), keepOpen: true } : {},
    );
}
