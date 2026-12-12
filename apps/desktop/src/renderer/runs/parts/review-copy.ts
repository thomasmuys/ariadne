import type { AgentRun } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { copySummary, createRemoval } from '../copy-controls.ts';
import type { RunsContext } from './context.ts';

/** Disk usage can take longer than the diff. Let the user read it meanwhile. */
export function reviewCopy(context: RunsContext, tab: HTMLElement) {
  const element = el('div', { className: 'review-copy', hidden: true });
  const loads = latestAnswer(() => context.visible && context.connected);
  let current: string | undefined;
  const removal = createRemoval({
    api: context.api,
    onError: context.onError,
    finish() {
      tab.focus();
      load(current);
    },
  });

  function load(id: string | undefined) {
    loads.drop();
    if (element.contains(document.activeElement)) tab.focus();
    removal.close();
    current = id;
    element.hidden = !id;
    if (!id) return;
    if (!context.connected) {
      element.textContent = 'Reconnect to check the working copy.';
      return;
    }
    const mine = loads.ask();
    element.textContent = 'Checking working copy…';
    context.api.call('runs.workingCopies', { id }).then(
      ({ copies }) => {
        if (mine.stale()) return;
        const copy = copies[0];
        if (!copy) {
          element.hidden = true;
          return;
        }
        const remove = button(
          'Remove working copy',
          () => removal.ask([copy], remove),
          {
            className: 'small quiet',
            disabled: copy.busy || copy.state === null,
          },
        );
        element.replaceChildren(
          el('span', {
            className: 'hint',
            textContent: 'Working copy · ' + copySummary(copy),
          }),
          el('span', { className: 'copy-branch', textContent: copy.path }),
          remove,
          removal.element,
        );
      },
      () => {
        if (!mine.stale())
          element.replaceChildren(
            'Could not check the working copy. ',
            button('Retry', () => load(id), { className: 'small' }),
          );
      },
    );
  }
  return {
    element,
    load: (run?: AgentRun) =>
      load(run?.review === 'pending' ? run.id : undefined),
    reconnect: () => load(current),
  };
}
