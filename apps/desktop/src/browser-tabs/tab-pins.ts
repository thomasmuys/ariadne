import type { MenuItemConstructorOptions } from 'electron';
import type { BrowserTab } from './browser-state.ts';

/** What a tab's right-click menu does. */
export type TabMenuAction = 'pin' | 'unpin' | 'close';

/**
 * A tab's right-click menu: Pin tab or Unpin tab, then Close tab. An
 * agent's tab can't be pinned: it would come back at every start.
 */
export function tabMenu(
  tab: BrowserTab,
  run: (action: TabMenuAction) => void,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (tab.pinned) items.push({ label: 'Unpin tab', click: () => run('unpin') });
  else if (!tab.byAgent) {
    items.push({ label: 'Pin tab', click: () => run('pin') });
  }
  if (items.length) items.push({ type: 'separator' });
  items.push({ label: 'Close tab', click: () => run('close') });
  return items;
}
