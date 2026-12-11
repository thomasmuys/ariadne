import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type { CertificateProblem } from '../../browser-tabs/certificate-error.ts';
import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';

/** What a tab is called: its page's title, else its host, else "New tab". */
export function tabLabel(tab: BrowserTab): string {
  const title = tab.title.trim();
  if (title) return title;
  if (!tab.url) return 'New tab';
  try {
    return new URL(tab.url).host || tab.url;
  } catch {
    return tab.url;
  }
}

/** The newer of two states; main numbers them as it sends them. */
export function newerState<T extends { version: number }>(
  current: T | undefined,
  next: T,
): T {
  return current && current.version >= next.version ? current : next;
}

/** What the page area's button does. */
export type MessageAction = 'new-tab' | 'reload' | 'back' | 'close-tab';

/** What the page area says when no page shows there. */
export interface PageMessage {
  /** A heading above the words, for a page that warns. */
  title?: string;
  text: string;
  /** Chromium's own name for the error, in small type under the words. */
  detail?: string;
  action: MessageAction | undefined;
}

/** What a site's certificate shows, after its name. */
const CERTIFICATE_PROBLEMS: Record<CertificateProblem, string> = {
  'other-site': 'showed a certificate that belongs to a different site.',
  expired:
    "showed a certificate that has expired or isn't valid yet. If your computer's date or time is wrong, correct it and reload.",
  'unknown-issuer':
    "showed a certificate from an issuer Ariadne doesn't trust.",
  revoked: 'showed a certificate that its issuer has withdrawn.',
  untrusted: "showed a certificate that can't be trusted.",
};

/** What the page area says when no page shows there, or undefined when one does. */
export function pageMessage(
  tab: BrowserTab | undefined,
): PageMessage | undefined {
  if (!tab) {
    return { text: 'No tabs are open.', action: 'new-tab' };
  }
  if (tab.certificate) {
    const { host, problem } = tab.certificate;
    return {
      title: "This connection isn't private",
      text: `${host} ${CERTIFICATE_PROBLEMS[problem]} Someone could be pretending to be the site to read what you send it, such as passwords, so Ariadne won't open it.`,
      ...(tab.error ? { detail: tab.error } : {}),
      action: tab.canGoBack ? 'back' : 'close-tab',
    };
  }
  if (tab.error) {
    return { text: `This page didn't load: ${tab.error}.`, action: 'reload' };
  }
  if (!tab.url) {
    return {
      text: 'Type a web address or search words above.',
      action: undefined,
    };
  }
  return undefined;
}

/** The active tab of a state. */
export function activeTab(
  state: BrowserState | undefined,
): BrowserTab | undefined {
  return state?.tabs.find((tab) => tab.id === state.activeId);
}

/**
 * The profile name a tab shows, once there is more than one profile to tell
 * apart. Agents' own profile shows none: the tab already says Agent. An
 * agent's tab in one of the user's profiles always names it, so the user
 * sees it browses with their sign-ins.
 */
export function profileBadge(
  profiles: BrowserProfiles | undefined,
  tab: Pick<BrowserTab, 'profile'> & { byAgent?: boolean },
): string | undefined {
  if (!profiles) return undefined;
  if (profiles.profiles.length < 2 && !tab.byAgent) return undefined;
  return profiles.profiles.find((profile) => profile.id === tab.profile)?.name;
}

/**
 * What a pinned tab shows, small: the first letter of its site, without
 * `www.`, else of its title; "N" for a new tab.
 */
export function pinnedMark(tab: BrowserTab): string {
  let name = tabLabel(tab);
  try {
    name = new URL(tab.url).hostname.replace(/^www\./, '') || name;
  } catch {
    // Not an address: the label's first letter will do.
  }
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}
