import { browserView } from './browser/browser-view.ts';
import { galleryView } from './gallery/gallery-view.ts';
import type { MainViewPlugin } from './main-view.ts';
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
export const VIEW_PLUGINS: readonly MainViewPlugin[] = [
  upcomingView,
  browserView,
  usageView,
  ...(ARIADNE_DEV_BUILD ? [galleryView] : []),
];
