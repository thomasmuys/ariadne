import { MAX_SITE_URL, type RpcInput } from '@ariadne/contracts';
import { webUrl } from './address.ts';
import type { BrowserTab } from './browser-state.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';

/** What history stores about a tab, as the host takes it. */
export type PageSeen = RpcInput<'browserHistory.record'>;

/**
 * What to record in history now that `tab` shows a new page (`navigated`)
 * or a new title, or undefined when nothing should be. Only the user's own
 * tabs count: agents browse in the same profile, but their pages are theirs.
 */
export function pageSeen(
  tab: BrowserTab,
  navigated: boolean,
): PageSeen | undefined {
  if (tab.byAgent || tab.profile === AGENT_PROFILE_ID || tab.error) {
    return undefined;
  }
  const url = webUrl(tab.url);
  // History keeps addresses up to the length the host takes.
  if (!url || url.length > MAX_SITE_URL) return undefined;
  return { profile: tab.profile, url, title: tab.title, navigated };
}
