import type { SampleContent } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { armOnce } from '../armed-button.ts';
import { dailyTitle, localDay } from '../daily-note.ts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';

/** What the sample control uses of the window's bridge. */
export type SampleApi = Pick<AriadneBridge, 'call' | 'onHostEvent'>;

export interface SampleControlOptions {
  api: SampleApi;
  /** Opens the sample's Start here page, after adding it or from Open. */
  openStart(pageId: string): void;
  onError(error: unknown): void;
  /** The current time, for the sprint's first day and yesterday's note. */
  now?: () => Date;
}

export interface SampleControl {
  readonly element: HTMLElement;
  /** Where the sample is; null when there is none, undefined while asking. */
  readonly content: SampleContent | null | undefined;
  /**
   * The sample's project; null when there is none or the host could not
   * say, undefined only while first asking.
   */
  projectId(): string | null | undefined;
  /** Asks the host again, as when the view it is in shows. */
  refresh(): void;
  /** Calls `listener` whenever `content` changes. */
  onChange(listener: () => void): void;
}

const ABOUT =
  'A made-up game project with linked pages, tasks on a board, a sprint and a daily note, to try Ariadne before you fill it with your own work.';
const PRESENT =
  'The sample project, Lantern Keeper, is in your workspace. Removing it deletes everything it added for good, with any changes made to it. Your own pages and tasks stay.';

/** The day before `now`, in the user's own time zone. */
function yesterday(now: Date): string {
  return localDay(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12),
  );
}

/** The row's line of text and its two buttons. */
function layout(actions: { act: () => void; remove: () => void }) {
  const status = el('p', { className: 'hint sample-status', textContent: '' });
  status.setAttribute('aria-live', 'polite');
  const main = button('Explore with sample content', actions.act);
  main.dataset.focusKey = 'sample:main';
  const remove = button('Remove sample content', () => undefined, {
    className: 'danger sample-remove',
    hidden: true,
  });
  remove.dataset.focusKey = 'sample:remove';
  armOnce(remove, {
    armedText: 'Confirm remove',
    armedLabel: 'Confirm: remove the sample content for good',
    onConfirm: actions.remove,
  });
  const element = el(
    'div',
    { className: 'sample-control', hidden: true },
    status,
    el('div', { className: 'sample-actions' }, main, remove),
  );
  return { element, status, main, remove };
}

/**
 * Adds, opens and removes the sample content: one row the Home guide and
 * Settings both show. Its buttons stay the same elements as the state
 * changes, so a host event never redraws one under the user.
 */
export function createSampleControl(
  options: SampleControlOptions,
): SampleControl {
  const { api, onError, now = () => new Date() } = options;
  let content: SampleContent | null | undefined;
  let busy = false;
  /** Whether the last question to the host failed. */
  let failed = false;
  /** Every load and change asks anew, so only the latest answer counts. */
  const answers = latestAnswer();
  const listeners = new Set<() => void>();

  const { element, status, main, remove } = layout({
    act: () => void act(),
    remove: () => void removeAll(),
  });

  function set(next: SampleContent | null): void {
    content = next;
    draw();
    for (const listener of listeners) listener();
  }

  function say(text: string): void {
    if (status.textContent !== text) status.textContent = text;
  }

  function draw(): void {
    element.hidden = content === undefined;
    const present = Boolean(content);
    if (!busy) {
      // Rewriting the same words would read them out again.
      say(present ? PRESENT : ABOUT);
      main.textContent = present
        ? 'Open sample content'
        : 'Explore with sample content';
    }
    if (!present && remove === document.activeElement) main.focus();
    remove.hidden = !present;
    for (const target of [main, remove]) {
      if (busy) target.setAttribute('aria-disabled', 'true');
      else target.removeAttribute('aria-disabled');
    }
  }

  function refresh(): void {
    const asked = answers.ask();
    api.call('sample.get').then(
      (answer) => {
        failed = false;
        if (!asked.stale() && !busy) set(answer);
      },
      (error: unknown) => {
        if (asked.stale()) return;
        failed = true;
        onError(error);
        for (const listener of listeners) listener();
      },
    );
  }

  /** Runs `work` with the buttons held, then keeps its answer. */
  async function change(
    saying: string,
    work: () => Promise<SampleContent | null>,
  ): Promise<SampleContent | null | undefined> {
    if (busy) return undefined;
    busy = true;
    answers.drop();
    say(saying);
    draw();
    try {
      const next = await work();
      busy = false;
      answers.drop();
      set(next);
      return next;
    } catch (error) {
      busy = false;
      draw();
      onError(error);
      refresh();
      return undefined;
    }
  }

  async function act(): Promise<void> {
    if (content) {
      if (!busy) options.openStart(content.startPageId);
      return;
    }
    const today = now();
    const day = yesterday(today);
    const added = await change('Adding the sample content…', () =>
      api.call('sample.add', {
        today: localDay(today),
        dailyNote: { date: day, title: dailyTitle(day) },
      }),
    );
    if (added) options.openStart(added.startPageId);
  }

  async function removeAll(): Promise<void> {
    await change('Removing the sample content…', async () => {
      await api.call('sample.remove');
      return null;
    });
  }

  // Added or removed in another window.
  api.onHostEvent((event) => {
    if (event.event === 'sample.changed') refresh();
  });

  return {
    element,
    get content() {
      return content;
    },
    projectId() {
      if (content === undefined) return failed ? null : undefined;
      return content?.projectId ?? null;
    },
    refresh,
    onChange(listener) {
      listeners.add(listener);
    },
  };
}
