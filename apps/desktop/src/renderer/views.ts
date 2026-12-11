import { browserView } from './browser/browser-view.ts';
import type { MainViewPlugin } from './main-view.ts';
import { upcomingView } from './upcoming/upcoming-switch.ts';

/**
 * Main-area views that need only the shell, each from its own module. Their
 * sidebar rows follow the built-in ones in this order. A new view adds one
 * line here and its stylesheet to `styles/index.css`.
 */
export const VIEW_PLUGINS: readonly MainViewPlugin[] = [
  upcomingView,
  browserView,
];
