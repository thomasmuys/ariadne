import {
  instructionsChanged,
  instructionsDiffer,
  type AgentRun,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import type { InstructionsFollower } from '../../project-instructions/follow-instructions.ts';
import {
  changedText,
  runToldRows,
  toldWhen,
  type OpenVersion,
  type ToldOpen,
} from '../../project-instructions/told-text.ts';
import type { RunsContext } from './context.ts';

/** What the run header needs to show what a run was told. */
export interface RunToldLinks {
  /** Each project's instructions as the window last heard them. */
  instructions: InstructionsFollower;
  openVersion: OpenVersion;
}

export interface RunTold {
  /** What it was told, beside the header's other buttons. */
  readonly toggle: HTMLButtonElement;
  /** The list it shows and hides. */
  readonly panel: HTMLElement;
  /** Instructions changed since: Send the new version or Dismiss. */
  readonly notice: HTMLElement;
  render(run: AgentRun): void;
  /** Opens or closes the list, as Ctrl+K's command does. */
  togglePanel(): void;
  /** Sends the new version, as Ctrl+K's command does; false when none waits. */
  send(): boolean;
  setConnected(): void;
}

const WAITING_TEXT = 'Answer its question first to send them.';

/** Ids for each panel, which its toggle names. */
let made = 0;

/**
 * What it was told: the project's instructions (the version the run got,
 * opening it), the repository files its agent reads, and, while it works,
 * a notice when the instructions changed since, to send the new version.
 */
export function createRunTold(
  context: RunsContext,
  links: RunToldLinks,
  runChanged: (run: AgentRun) => void,
): RunTold {
  const { panel, when, list, later, laterSend, toggle, togglePanel } =
    createPanel(() => void sendWith(laterSend));
  const { notice, changed, sendButton, dismiss } = createNotice(
    () => void sendWith(sendButton),
    () => void doDismiss(),
  );

  /** The run drawn last; another run closes the list. */
  let shown: AgentRun | undefined;
  let busy = false;
  /** Waiting for an answer: sending now would decline its question. */
  let waiting = false;
  /** Projects whose instructions this header asked for once. */
  const asked = new Set<string>();

  links.instructions.onChange((state) => {
    const run = shown && context.list.get(shown.id);
    if (run?.projectId === state.projectId) render(run);
  });

  /** The project's digest now; undefined until the window knows it. */
  function digestNow(run: AgentRun): string | null | undefined {
    if (run.projectId === null) return undefined;
    const state = links.instructions.get(run.projectId);
    if (!state && !asked.has(run.projectId)) {
      asked.add(run.projectId);
      const projectId = run.projectId;
      links.instructions.load(projectId).catch(() => {
        // Offline, or deleted meanwhile: ask again at the next draw.
        asked.delete(projectId);
      });
    }
    return state?.digest;
  }

  function renderList(run: AgentRun): void {
    when.textContent = run.told ? toldWhen(run.told) : '';
    when.hidden = !run.told;
    list.replaceChildren(...toldItems(run, links.openVersion));
  }

  function render(run: AgentRun): void {
    if (run.id !== shown?.id) {
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }
    shown = run;
    // Runs started from no project, or not yet, have nothing to show.
    toggle.hidden = run.status === 'queued' && run.told === null;
    renderList(run);
    const now = digestNow(run);
    const differs = now !== undefined && instructionsDiffer(run, now);
    const offer = differs && instructionsChanged(run, now);
    // Kept while the user presses its buttons; the answer redraws it.
    if (busy) return;
    notice.hidden = !offer;
    later.hidden = !differs || offer;
    waiting = run.status === 'waiting';
    if (differs && run.told)
      changed.textContent =
        changedText(run.told, now) + (waiting ? ` ${WAITING_TEXT}` : '');
    const label =
      now === null ? 'Tell it they were removed' : 'Send the new version';
    sendButton.textContent = label;
    laterSend.textContent = label;
    setConnected();
  }

  /** After the notice goes, the keyboard goes to What it was told. */
  function afterNotice(hadFocus: boolean): void {
    if (hadFocus && notice.hidden && later.hidden) toggle.focus();
  }

  async function act(
    label: HTMLButtonElement,
    busyText: string,
    call: (run: AgentRun) => Promise<AgentRun>,
  ): Promise<void> {
    const run = shown;
    if (!run || busy || !context.connected) return;
    const hadFocus =
      notice.contains(document.activeElement) ||
      later.contains(document.activeElement);
    const before = label.textContent;
    busy = true;
    label.textContent = busyText;
    setConnected();
    try {
      runChanged(await call(run));
    } catch (error) {
      context.onError(error);
    } finally {
      busy = false;
      label.textContent = before;
      const now = context.list.get(run.id);
      if (now && shown?.id === run.id) render(now);
      afterNotice(hadFocus);
    }
  }

  const sendWith = (label: HTMLButtonElement) =>
    act(label, 'Sending…', (run) =>
      context.api.call('runs.sendInstructions', { id: run.id }),
    );

  const doDismiss = () =>
    act(dismiss, 'Dismissing…', (run) =>
      context.api.call('runs.dismissInstructions', {
        id: run.id,
        digest: digestNow(run) ?? null,
      }),
    );

  function setConnected(): void {
    sendButton.disabled = busy || waiting || !context.connected;
    laterSend.disabled = sendButton.disabled;
    dismiss.disabled = busy || !context.connected;
  }

  return {
    toggle,
    panel,
    notice,
    render,
    togglePanel,
    send() {
      if (notice.hidden && later.hidden) return false;
      void sendWith(notice.hidden ? laterSend : sendButton);
      return true;
    },
    setConnected,
  };
}

/** The What it was told button and the list it opens and closes. */
function createPanel(sendLater: () => void) {
  const id = `run-told-${++made}`;
  const when = el('p', { className: 'run-told-when hint' });
  const list = el('ul', { className: 'run-told-list' });
  // Once the notice is dismissed, the panel still offers to send them.
  const laterSend = button('Send the new version', sendLater, {
    className: 'quiet small',
  });
  const later = el(
    'p',
    { className: 'run-told-later' },
    el('span', {
      className: 'run-told-detail',
      textContent: 'The project’s instructions changed since.',
    }),
    laterSend,
  );
  later.hidden = true;
  const panel = el('div', { className: 'run-told', id }, when, list, later);
  panel.hidden = true;
  const toggle = button('What it was told', () => togglePanel(), {
    className: 'small run-told-toggle',
  });
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  function togglePanel(): void {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
  }
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    togglePanel();
    toggle.focus();
  });
  return { panel, when, list, later, laterSend, toggle, togglePanel };
}

/** The notice a working run shows when its instructions changed since. */
function createNotice(send: () => void, dismissIt: () => void) {
  const changed = el('span', { className: 'run-told-changed-text' });
  const sendButton = button('Send the new version', send, {
    className: 'small primary',
  });
  const dismiss = button('Dismiss', dismissIt, { className: 'quiet small' });
  const notice = el(
    'div',
    { className: 'run-told-changed' },
    changed,
    el('span', { className: 'run-told-actions' }, sendButton, dismiss),
  );
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  return { notice, changed, sendButton, dismiss };
}

/** What it was told, a row each, with Open this version where it has one. */
function toldItems(run: AgentRun, openVersion: OpenVersion): HTMLElement[] {
  return runToldRows(run.told).map((row) => {
    const item = el(
      'li',
      {},
      el('span', { className: 'run-told-label', textContent: row.label }),
      el('span', { className: 'run-told-detail', textContent: row.detail }),
    );
    const target: ToldOpen | undefined = row.open;
    if (target) {
      const opener = button(
        target.versionId === null ? 'Open page' : 'Open this version',
        () => openVersion(target.pageId, target.versionId),
        { className: 'quiet small' },
      );
      opener.setAttribute(
        'aria-label',
        target.versionId === null
          ? `Open ${row.label}`
          : `Open the version of ${row.label} it got`,
      );
      item.append(opener);
    }
    return item;
  });
}
