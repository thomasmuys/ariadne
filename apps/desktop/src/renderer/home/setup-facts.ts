import { INBOX_TITLE } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { CAPTURED_KEY } from '../capture/save-capture.ts';
import {
  checkConnections,
  connectionStatuses,
  onConnectionChecks,
} from '../connection-checks.ts';
import { aiReady, type SetupFacts } from './setup-steps.ts';
import { latestAnswerPer } from '../latest-answer.ts';

/** What the first-start guide uses of the window's bridge. */
export type SetupGuideApi = Pick<
  AriadneBridge,
  | 'call'
  | 'onHostEvent'
  | 'getCaptureShortcut'
  | 'onCaptureShortcut'
  | 'openCapture'
  | 'openExternal'
>;

/**
 * What the first-start guide asks the host and the app, and what it learned.
 * Each kind of answer keeps only its newest request, so an older answer
 * that lands last never replaces a newer one.
 */
export interface SetupFactsLoader {
  /** The answers so far. */
  readonly facts: SetupFacts;
  /** Whether a check of the AI connections is on its way. */
  checking(): boolean;
  /**
   * Asks again about every step, or with `undoneOnly` only about the steps
   * not done yet (a window that got focus back).
   */
  refresh(undoneOnly?: boolean): void;
  loadProjects(): Promise<void>;
  checkConnections(): Promise<void>;
  loadShortcut(): void;
  /** Reads again whether anything was captured. */
  readCaptured(): void;
}

export function createSetupFacts({
  api,
  storage,
  changed,
  onError,
}: {
  api: SetupGuideApi;
  /** Where quick capture notes that it saved something. */
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** An answer arrived or a check started. */
  changed(): void;
  onError(error: unknown): void;
}): SetupFactsLoader {
  const facts: SetupFacts = {
    projects: undefined,
    connections: connectionStatuses(),
    captured: storage.getItem(CAPTURED_KEY) !== null,
    shortcut: undefined,
  };
  const answers = latestAnswerPer<'projects' | 'connections'>();
  let checks = 0;

  /** Asks for one kind of answer; only the latest asked is kept. */
  function load<K extends 'projects' | 'connections'>(
    key: K,
    fetch: () => Promise<SetupFacts[K]>,
    fallback: (error: unknown) => SetupFacts[K] | undefined,
  ): Promise<void> {
    const asked = answers.ask(key);
    return fetch()
      .catch(fallback)
      .then((value) => {
        if (asked.stale() || value === undefined) return;
        facts[key] = value;
        changed();
      });
  }

  const loadProjects = () =>
    load(
      'projects',
      () => api.call('projects.list'),
      (error) => void onError(error),
    );

  /**
   * Checks every AI connection. The answer comes through the window's
   * shared checks, so Settings and the model picker show the same; a check
   * made there ticks the step here too.
   */
  function checkAi(): Promise<void> {
    const asked = answers.ask('connections');
    checks += 1;
    changed();
    return checkConnections(api)
      .then(
        () => undefined,
        () => {
          if (!asked.stale()) facts.connections = 'failed';
        },
      )
      .finally(() => {
        checks -= 1;
        changed();
      });
  }
  onConnectionChecks(() => {
    answers.drop('connections');
    facts.connections = connectionStatuses();
    changed();
  });

  /**
   * A workspace that captured before the guide existed has an Inbox but no
   * note of it: count that as having tried quick capture.
   */
  async function lookForInbox(): Promise<void> {
    if (facts.captured) return;
    const pages = await api.call('pages.list');
    if (!pages.some((p) => p.parentId === null && p.title === INBOX_TITLE))
      return;
    storage.setItem(CAPTURED_KEY, new Date().toISOString());
    facts.captured = true;
    changed();
  }

  function refresh(undoneOnly = false): void {
    const projectsDone = facts.projects?.some((p) => p.folders.length > 0);
    if (!undoneOnly || !projectsDone) void loadProjects();
    if (!undoneOnly || !aiReady(facts.connections)) void checkAi();
    lookForInbox().catch(onError);
  }

  api.onCaptureShortcut((state) => {
    facts.shortcut = state;
    changed();
  });

  return {
    facts,
    checking: () => checks > 0,
    refresh,
    readCaptured() {
      facts.captured = storage.getItem(CAPTURED_KEY) !== null;
    },
    loadProjects,
    checkConnections: checkAi,
    loadShortcut() {
      api.getCaptureShortcut().then((state) => {
        facts.shortcut = state;
        changed();
      }, onError);
    },
  };
}
