import type { AriadneBridge } from '../../ipc.ts';
import type { UpdateState } from '../../update-state.ts';
import { el } from '../dom.ts';
import {
  buildOf,
  buildsSince,
  parseChangelog,
  type BuildEntry,
} from './changelog.ts';
import { drawBuild } from './whats-new-section.ts';

type UpdateChangesApi = Pick<
  AriadneBridge,
  'getUpdateState' | 'onUpdateState' | 'getReleaseChangelog'
>;

/** The build an update offers, while one is on offer or on its way. */
function offeredVersion(state: UpdateState | undefined): string | undefined {
  switch (state?.status) {
    case 'available':
    case 'downloading':
    case 'installing':
    case 'ready':
      return state.version;
    default:
      return undefined;
  }
}

/**
 * The builds between `current` and `offered` from the offered build's own
 * changelog, newest first; undefined when it has none or does not read.
 */
export function offeredBuilds(
  data: unknown,
  current: string,
  offered: string,
): BuildEntry[] | undefined {
  const to = buildOf(offered);
  if (data === undefined || to === undefined) return undefined;
  try {
    return buildsSince(parseChangelog(data), buildOf(current) ?? 0, to);
  } catch {
    return undefined;
  }
}

/**
 * Settings › Updates, under the update line: what the offered update brings,
 * per build, read from its release. Draws once per offered build, so the
 * download's progress never redraws it under the user.
 */
export function createUpdateChanges(
  root: HTMLElement,
  api: UpdateChangesApi,
): void {
  root.hidden = true;
  /** The offered build the list is for (or loading for). */
  let shownFor: string | undefined;
  /** The last load failed: try again at the next check. */
  let failed = false;
  /** Answers for an older offer must not replace a newer one. */
  let sequence = 0;

  const heading = el('h3', { className: 'settings-subhead' });
  const note = (text: string) =>
    el('p', { className: 'update-changes-note', textContent: text });

  function load(state: UpdateState, offered: string): void {
    shownFor = offered;
    failed = false;
    const sent = ++sequence;
    const from = buildOf(state.current);
    heading.textContent =
      from === undefined ? 'In this update' : `New since build ${from}`;
    root.replaceChildren(heading, note('Loading what changed…'));
    root.hidden = false;
    api.getReleaseChangelog(offered).then(
      (data) => {
        if (sent !== sequence) return;
        const builds = offeredBuilds(data, state.current, offered);
        if (!builds?.length) {
          root.replaceChildren(
            heading,
            note("This build's changes aren't published with it."),
          );
          return;
        }
        root.replaceChildren(
          heading,
          el(
            'div',
            { className: 'whats-new-list' },
            ...builds.map((entry) => drawBuild(entry, false)),
          ),
        );
      },
      () => {
        if (sent !== sequence) return;
        failed = true;
        root.replaceChildren(
          heading,
          note(
            "Can't load what changed right now. Ariadne tries again at the next check.",
          ),
        );
      },
    );
  }

  function follow(state: UpdateState | undefined): void {
    const offered = offeredVersion(state);
    if (!state || offered === undefined) {
      // Checking again: a failed load gets another try.
      if (failed) shownFor = undefined;
      if (state?.status !== 'checking') {
        root.hidden = true;
        shownFor = undefined;
        sequence += 1;
      }
      return;
    }
    if (offered !== shownFor) load(state, offered);
    else root.hidden = false;
  }

  let pushed = false;
  api.onUpdateState((state) => {
    pushed = true;
    follow(state);
  });
  void api.getUpdateState().then((initial) => {
    // A pushed state may already be newer.
    if (!pushed) follow(initial);
  });
}
