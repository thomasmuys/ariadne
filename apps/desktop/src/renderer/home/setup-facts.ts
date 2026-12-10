import type { AriadneBridge } from '../../ipc.ts';
import type { SetupFacts } from './setup-steps.ts';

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
 * Each kind of answer has its own sequence counter, so an older answer that
 * lands last never replaces a newer one.
 */
export interface SetupFactsLoader {
  /** The answers so far; `captured` is read by the guide itself. */
  readonly facts: SetupFacts;
  /** Whether a Claude Code check is on its way. */
  checking(): boolean;
  /** Asks everything again: projects, Claude Code, the assistant. */
  refresh(): void;
  loadProjects(): Promise<void>;
  checkSignIn(): Promise<void>;
  loadShortcut(): void;
  /** Looks for a provider's key while that step is not done. */
  pollKeys(): void;
}

export function createSetupFacts({
  api,
  changed,
  onError,
}: {
  api: SetupGuideApi;
  /** An answer arrived or a check started. */
  changed(): void;
  onError(error: unknown): void;
}): SetupFactsLoader {
  const facts: SetupFacts = {
    projects: undefined,
    signIn: undefined,
    assistant: undefined,
    captured: false,
    shortcut: undefined,
  };
  const asked = { projects: 0, signIn: 0, assistant: 0 };
  let checks = 0;

  /** Asks for one kind of answer; only the latest asked is kept. */
  function load<K extends keyof typeof asked>(
    key: K,
    fetch: () => Promise<SetupFacts[K]>,
    fallback: (error: unknown) => SetupFacts[K] | undefined,
  ): Promise<void> {
    const sequence = ++asked[key];
    return fetch()
      .catch(fallback)
      .then((value) => {
        if (sequence !== asked[key] || value === undefined) return;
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

  function checkSignIn(): Promise<void> {
    checks += 1;
    changed();
    return load(
      'signIn',
      async () => (await api.call('runs.claudeSignIn')).state,
      // A host that cannot ask is as good as no answer.
      () => 'unknown',
    ).finally(() => {
      checks -= 1;
      changed();
    });
  }

  /** Whether a provider has a key, or else a local server lists a model. */
  const loadAssistant = () =>
    load(
      'assistant',
      async () => {
        const providers = await api.call('ai.providers');
        if (providers.some((p) => p.hasKey)) return true;
        return (await api.call('ai.localServer')).models.length > 0;
      },
      (error) => void onError(error),
    );

  api.onCaptureShortcut((state) => {
    facts.shortcut = state;
    changed();
  });

  return {
    facts,
    checking: () => checks > 0,
    refresh() {
      void loadProjects();
      void checkSignIn();
      void loadAssistant();
    },
    loadProjects,
    checkSignIn,
    loadShortcut() {
      api.getCaptureShortcut().then((state) => {
        facts.shortcut = state;
        changed();
      }, onError);
    },
    // A key added in the Ask AI panel beside Home raises no event.
    pollKeys() {
      if (facts.assistant !== false) return;
      api.call('ai.providers').then(
        (providers) => {
          if (facts.assistant !== false || !providers.some((p) => p.hasKey))
            return;
          facts.assistant = true;
          changed();
        },
        () => {
          // The next look tries again; a lost host shows in the sidebar.
        },
      );
    },
  };
}
