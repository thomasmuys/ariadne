import { sizeLabel, type WorkingCopy } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';

const STATE = {
  local: 'Only local',
  pushed: 'Pushed',
  merged: 'Merged',
  empty: 'No changes',
};

export function copySummary(copy: WorkingCopy): string {
  const hours = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(copy.createdAt)) / 3600000),
  );
  const age =
    hours < 1
      ? 'Under an hour old'
      : hours < 24
        ? `${hours} h old`
        : `${Math.floor(hours / 24)} d old`;
  return [
    copy.state && STATE[copy.state],
    copy.bytes === null ? 'Size unavailable' : sizeLabel(copy.bytes),
    age,
    copy.busy && 'In use',
    copy.problem,
  ]
    .filter(Boolean)
    .join(' · ');
}

interface RemovalOptions {
  api: Pick<AriadneBridge, 'call'>;
  onError(error: unknown): void;
  finish(): void;
}

/** Confirm exactly the copies shown, even if a refresh changes the list. */
export function createRemoval(options: RemovalOptions) {
  const warning = el('p', { className: 'copy-warning' });
  const confirm = button('Confirm removal', () => void remove(), {
    className: 'danger small',
  });
  const cancel = button('Cancel', () => close(true), { className: 'small' });
  const element = el(
    'div',
    { className: 'copy-confirm', hidden: true },
    warning,
    el('div', { className: 'settings-actions' }, cancel, confirm),
  );
  const writes = latestAnswer();
  let selected: readonly WorkingCopy[] = [];
  let trigger: HTMLElement | undefined;

  function close(focus = false): void {
    writes.drop();
    element.hidden = true;
    selected = [];
    if (focus) trigger?.focus();
    trigger = undefined;
  }
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || confirm.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });

  async function remove(): Promise<void> {
    const mine = writes.ask();
    confirm.textContent = 'Removing…';
    confirm.disabled = cancel.disabled = true;
    const failed: string[] = [];
    let last: unknown;
    for (const copy of selected) {
      if (mine.stale()) return;
      try {
        await options.api.call('runs.removeCopy', {
          id: copy.id,
          confirmLocal: copy.state === 'local',
        });
      } catch (error) {
        failed.push(copy.branch || copy.title);
        last = error;
      }
    }
    if (mine.stale()) return;
    if (failed.length === 1) options.onError(last);
    else if (failed.length)
      options.onError(
        new Error(
          `Could not remove ${failed.length} working copies: ${failed.join(', ')}. Choose Refresh and try again.`,
        ),
      );
    close();
    options.finish();
  }

  return {
    element,
    close,
    get busy() {
      return !element.hidden && confirm.disabled;
    },
    ask(copies: readonly WorkingCopy[], from: HTMLElement) {
      if (!element.hidden && confirm.disabled) return;
      selected = copies;
      trigger = from;
      const local = copies.filter((copy) => copy.state === 'local');
      const target =
        copies.length === 1
          ? 'the working copy of “' + copies[0]!.title + '”'
          : `${copies.length} working copies`;
      warning.textContent =
        `Remove ${target}? Branches and commits stay. This ends review and cannot be undone.` +
        (local.length
          ? ` Unpushed work in ${local.map((copy) => copy.branch).join(', ')}. Uncommitted changes will be lost. Choose Keep branch in the review to save them first.`
          : '');
      confirm.disabled = cancel.disabled = element.hidden = false;
      confirm.textContent = 'Confirm removal';
      cancel.focus();
    },
  };
}
