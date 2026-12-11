import type { OutsideUsageStatus } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { versionTime } from '../history.ts';
import { latestAnswer } from '../latest-answer.ts';
import type {
  SettingsContext,
  SettingsPart,
} from '../settings/settings-section.ts';

/** How reading the tools' logs goes, in words; '' before anything is known. */
export function outsideStatusText(
  status: OutsideUsageStatus,
  now = new Date(),
): string {
  if (!status.on)
    return 'Off: only work done in Ariadne counts. What was read stays, and shows again when you turn this on.';
  const files = `${status.files.toLocaleString('en')} log ${status.files === 1 ? 'file' : 'files'}`;
  const read =
    status.readAt === null
      ? `Reading the AI tools’ logs on this computer (${files} so far).`
      : `Read ${files} from the AI tools, ${versionTime(status.readAt, now)}.`;
  const skipped =
    status.skipped === 0
      ? ''
      : ` ${status.skipped.toLocaleString('en')} ${status.skipped === 1 ? 'line' : 'lines'} could not be read and ${status.skipped === 1 ? 'was' : 'were'} skipped.`;
  return read + skipped;
}

/**
 * Settings › Usage › Count use outside Ariadne: whether work with the AI
 * tools done in a terminal or another app on this computer counts, and
 * how reading their logs goes.
 */
export function mountOutsideSetting(
  root: HTMLElement,
  {
    api,
    onError,
    connected,
  }: Pick<SettingsContext, 'api' | 'onError' | 'connected'>,
): SettingsPart {
  const heading = el('h3', {
    className: 'settings-subhead',
    textContent: 'Use outside Ariadne',
  });
  const box = el('input', { type: 'checkbox', id: 'usage-outside' });
  const label = el(
    'label',
    { className: 'setting-check' },
    box,
    'Count AI tools’ use outside Ariadne',
  );
  const help = el('p', {
    className: 'settings-intro',
    textContent:
      'Reads the usage figures Claude Code, Codex, Gemini CLI, Antigravity CLI and Copilot CLI keep on this computer, for every sign-in folder in Settings › AI, so work in a terminal or another app counts too. Never the text of the work, and never a sign-in.',
  });
  const summary = el('p', { className: 'settings-status' });
  const problem = el('p', { className: 'usage-price-problem' });
  problem.hidden = true;
  root.append(heading, label, help, summary, problem);

  let shown = false;
  const loads = latestAnswer(() => shown);
  /** Only the newest choice's answer is drawn: a quick off and on ends on. */
  const writes = latestAnswer(() => shown);

  function draw(status: OutsideUsageStatus): void {
    box.checked = status.on;
    summary.textContent = outsideStatusText(status);
    problem.textContent = status.on ? (status.problem ?? '') : '';
    problem.hidden = problem.textContent === '';
  }

  function load(): void {
    if (!shown || !connected()) return;
    const mine = loads.ask();
    api.call('usage.outside', undefined).then(
      (status) => {
        if (!mine.stale()) draw(status);
      },
      (error: unknown) => {
        if (!mine.stale()) onError(error);
      },
    );
  }

  box.addEventListener('change', () => {
    const on = box.checked;
    // Newer than any status on its way.
    loads.drop();
    const mine = writes.ask();
    box.setAttribute('aria-busy', 'true');
    api.call('usage.setOutside', { on }).then(
      (status) => {
        if (mine.stale()) return;
        box.removeAttribute('aria-busy');
        draw(status);
      },
      (error: unknown) => {
        onError(
          new Error(
            `Could not turn ${on ? 'on' : 'off'} counting use outside Ariadne: ${errorText(error)}`,
          ),
        );
        if (mine.stale()) return;
        box.removeAttribute('aria-busy');
        load();
      },
    );
  });

  api.onHostEvent((event) => {
    // While a choice is on its way, its own answer is drawn instead.
    if (event.event !== 'usage.outsideChanged' || box.hasAttribute('aria-busy'))
      return;
    loads.drop();
    if (shown) draw(event.data);
  });

  return {
    show() {
      shown = true;
      load();
    },
    hide() {
      shown = false;
      loads.drop();
      writes.drop();
      box.removeAttribute('aria-busy');
    },
    setConnected(isConnected) {
      if (isConnected) load();
    },
  };
}
