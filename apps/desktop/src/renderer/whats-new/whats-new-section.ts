import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import {
  buildOf,
  buildsSince,
  parseChangelog,
  plainLine,
  upkeepLine,
  type BuildEntry,
  type Changelog,
} from './changelog.ts';
import data from './changelog.json' with { type: 'json' };

/** The newest build whose changes the user has seen in this section. */
export const SEEN_KEY = 'ariadne:whats-new-seen';

type WhatsNewApi = Pick<AriadneBridge, 'getUpdateState'>;

const DAY = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-12-10` as the user's locale writes a day. */
function dayLabel(date: string): string {
  return DAY.format(new Date(`${date}T00:00:00Z`));
}

/** One build's heading and its list of changes. */
export function drawBuild(
  entry: BuildEntry,
  isNew: boolean,
  level: 'h3' | 'h4' = 'h3',
): HTMLElement {
  const heading = el(
    level,
    { className: 'whats-new-build' },
    `Build ${entry.build}`,
    el('span', {
      className: 'whats-new-date',
      textContent: ` · ${dayLabel(entry.date)}`,
    }),
  );
  if (isNew) {
    heading.append(
      ' ',
      el('span', { className: 'nav-badge', textContent: 'New' }),
    );
  }
  const upkeep = upkeepLine(entry);
  const list = el(
    'ul',
    { className: 'whats-new-changes' },
    ...entry.changes.map((change) =>
      el('li', { textContent: plainLine(change.text) }),
    ),
    ...(upkeep
      ? [el('li', { className: 'whats-new-upkeep', textContent: upkeep })]
      : []),
  );
  return el('section', { className: 'whats-new-entry' }, heading, list);
}

/**
 * What a window shows of the changelog: which builds are new since the one
 * the user last looked at, and the line that says so. `seen` is undefined on
 * a first start, which marks nothing new.
 */
export function newSince(
  changelog: Changelog,
  seen: number | undefined,
  current: number | undefined,
): { builds: Set<number>; summary: string | undefined } {
  if (seen === undefined || current === undefined || seen >= current) {
    return { builds: new Set(), summary: undefined };
  }
  const builds = buildsSince(changelog, seen, current);
  return {
    builds: new Set(builds.map((entry) => entry.build)),
    summary: `New since build ${seen}, the one you had before: ${builds.length === 1 ? '1 build' : `${builds.length} builds`}.`,
  };
}

/** The build number stored as seen, if one is. */
function storedSeen(): number | undefined {
  const value = Number(localStorage.getItem(SEEN_KEY));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Draws the changelog into `root` and, after an update, marks the section
 * (and the Settings button) until the user opens it. Returns what to do
 * when the section shows.
 */
export function createWhatsNew(
  root: HTMLElement,
  api: WhatsNewApi,
  attention: (reason: string | undefined) => void,
  changelog: Changelog = parseChangelog(data),
): { show(): void; hide(): void } {
  let current: number | undefined;
  /** The section shows now: what is new is seen as soon as it is known. */
  let shown = false;
  const summary = el('p', { className: 'whats-new-summary', hidden: true });
  const list = el('div', { className: 'whats-new-list' });
  root.append(summary, list);

  function draw(fresh: Set<number>, line: string | undefined): void {
    summary.hidden = line === undefined;
    summary.textContent = line ?? '';
    list.replaceChildren(
      ...changelog.builds.map((entry) =>
        drawBuild(entry, fresh.has(entry.build)),
      ),
    );
  }
  draw(new Set(), undefined);

  void api.getUpdateState().then(
    (state) => {
      current = state ? buildOf(state.current) : undefined;
      if (current === undefined) return;
      const seen = storedSeen();
      // A first start, or a build older than the last one seen (rolled back).
      if (seen === undefined || seen > current) {
        localStorage.setItem(SEEN_KEY, String(current));
        return;
      }
      const fresh = newSince(changelog, seen, current);
      if (fresh.summary === undefined) return;
      draw(fresh.builds, fresh.summary);
      if (shown) markSeen();
      else attention(`Ariadne updated to build ${current}. See what's new.`);
    },
    // Without the build number nothing is marked new; the list still shows.
    () => undefined,
  );

  /** Seen: the mark goes, and the New labels stay until the next start. */
  function markSeen(): void {
    if (current === undefined) return;
    localStorage.setItem(SEEN_KEY, String(current));
    attention(undefined);
  }

  return {
    show() {
      shown = true;
      markSeen();
    },
    hide() {
      shown = false;
    },
  };
}

/** Settings > What's new: every build's changes, newest first. */
export const whatsNewSection: SettingsSection = {
  id: 'whats-new',
  label: "What's new",
  group: 'Ariadne',
  description: 'What each build of Ariadne changed, newest first.',
  keywords: ['changelog', 'changes', 'release notes', 'builds', 'version'],
  mount(root, { api, attention }) {
    return createWhatsNew(root, api, attention);
  },
};
