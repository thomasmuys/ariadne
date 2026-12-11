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
import { latestAnswer } from '../latest-answer.ts';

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
 * per build, read from its release. Loads only while Updates shows, once per
 * offered build, so the download's progress never redraws it under the user;
 * after a failure, showing Updates again tries again.
 */
export function createUpdateChanges(
  root: HTMLElement,
  api: UpdateChangesApi,
): { show(): void; hide(): void } {
  root.hidden = true;
  let state: UpdateState | undefined;
  /** Updates shows now. */
  let visible = false;
  /** The offered build the list is for (or loading for). */
  let shownFor: string | undefined;
  /** The last load failed: the next show tries again. */
  let failed = false;
  /** Answers for an older offer must not replace a newer one. */
  const answers = latestAnswer();

  const heading = el('h3', {
    className: 'settings-subhead',
    id: 'update-changes-title',
  });
  root.setAttribute('aria-labelledby', heading.id);
  const note = (text: string) =>
    el('p', { className: 'update-changes-note', textContent: text });

  function load(offered: string, current: string): void {
    shownFor = offered;
    failed = false;
    const sent = answers.ask();
    const from = buildOf(current);
    heading.textContent =
      from === undefined ? 'In this update' : `New since build ${from}`;
    root.replaceChildren(heading, note('Loading what changed…'));
    api.getReleaseChangelog(offered).then(
      (data) => {
        if (sent.stale()) return;
        const builds = offeredBuilds(data, current, offered);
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
            ...builds.map((entry) => drawBuild(entry, false, 'h4')),
          ),
        );
      },
      () => {
        if (sent.stale()) return;
        failed = true;
        root.replaceChildren(
          heading,
          note(
            "Can't load what changed right now. Ariadne tries again the next time you open Updates.",
          ),
        );
      },
    );
  }

  function update(): void {
    const offered = offeredVersion(state);
    if (!state || offered === undefined) {
      root.hidden = true;
      shownFor = undefined;
      // A late answer for an offer that is gone is dropped.
      answers.drop();
      return;
    }
    if (visible && offered !== shownFor) load(offered, state.current);
    root.hidden = shownFor !== offered;
  }

  let pushed = false;
  api.onUpdateState((next) => {
    pushed = true;
    state = next;
    update();
  });
  void api.getUpdateState().then((initial) => {
    // A pushed state may already be newer.
    if (pushed) return;
    state = initial;
    update();
  });

  return {
    show() {
      visible = true;
      if (failed) shownFor = undefined;
      update();
    },
    hide() {
      visible = false;
    },
  };
}
