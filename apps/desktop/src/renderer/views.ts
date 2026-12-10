import { browserView } from './browser/browser-view.ts';
import { mailView } from './mail/mail-view.ts';
import type { MainViewPlugin } from './main-view.ts';

/**
 * Main-area views that need only the shell, each from its own module. Their
 * sidebar rows follow the built-in ones in this order. A new view adds one
 * line here and its stylesheet to `styles/index.css`.
 */
export const VIEW_PLUGINS: readonly MainViewPlugin[] = [mailView, browserView];
