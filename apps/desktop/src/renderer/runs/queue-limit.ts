import { MAX_RUN_QUEUE_LIMIT } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { copySettings } from './copy-settings.ts';
import { latestAnswer } from '../latest-answer.ts';

interface QueueLimitContext {
  api: Pick<AriadneBridge, 'call'>;
  connected(): boolean;
  onError(error: unknown): void;
}

interface QueueLimit {
  /** How many queued runs work at a time. */
  readonly select: Picker;
  /** Loads the limit; the choice stays off until it arrives. */
  load(): void;
  /** Turns the choice off until the next load. */
  disable(): void;
}

/** The choice of how many queued runs work at a time, kept on the host. */
function createQueueLimit(context: QueueLimitContext): QueueLimit {
  const select = createPicker({
    className: 'field queue-limit',
    choices: Array.from({ length: MAX_RUN_QUEUE_LIMIT }, (_, at) => ({
      value: String(at + 1),
      text: String(at + 1),
    })),
  });
  select.id = 'queue-limit';
  select.disabled = true;
  /** Every load or change of the limit asks anew. */
  const answers = latestAnswer();

  function load(): void {
    const mine = answers.ask();
    if (!context.connected()) {
      select.disabled = true;
      return;
    }
    context.api.call('runs.queueLimit', {}).then(
      ({ limit }) => {
        if (mine.stale()) return;
        // Not under the user's hand while they pick one.
        if (document.activeElement !== select) select.value = String(limit);
        select.disabled = !context.connected();
      },
      (error: unknown) => {
        if (!mine.stale()) context.onError(error);
      },
    );
  }

  select.addEventListener('change', () => {
    const limit = Number(select.value);
    const mine = answers.ask();
    context.api.call('runs.setQueueLimit', { limit }).then(
      (result) => {
        if (!mine.stale() && document.activeElement !== select)
          select.value = String(result.limit);
      },
      (error: unknown) => {
        context.onError(error);
        if (!mine.stale()) load();
      },
    );
  });

  return {
    select,
    load,
    disable() {
      answers.drop();
      select.disabled = true;
    },
  };
}

/**
 * Settings > Agents: how many queued runs work at a time. Which projects may
 * send runs to the cloud is each project's own setting, in Projects.
 */
export const agentsSection: SettingsSection = {
  id: 'agents',
  label: 'Agents',
  group: 'AI',
  description:
    'A queued run waits its turn, then works on a new Git branch in its own copy of the folder.',
  keywords: [
    'queue',
    'runs',
    'claude code',
    'parallel',
    'cloud',
    'working copies',
    'worktrees',
    'clean up',
  ],
  settings: [
    {
      label: 'Working copies',
      help: 'Remove working copies or clean up merged runs after a number of days.',
      keywords: ['worktrees', 'disk', 'space', 'branches'],
      anchor: 'working-copies',
    },
    {
      label: 'Queued runs at a time',
      help: 'How many queued agent runs work at once.',
      keywords: ['parallel', 'limit', 'concurrent'],
      anchor: 'queue-limit',
    },
    {
      label: 'Improve Ariadne',
      help: 'Runs an agent on your copy of Ariadne’s source.',
      keywords: ['source', 'contribute'],
      anchor: 'settings-improve',
    },
  ],
  mount(root, context) {
    const limit = createQueueLimit(context);
    const copies = copySettings(context);
    context.commands.add({
      id: 'runs.working-copies',
      title: 'Open working copies',
      keywords: ['worktrees', 'disk', 'space', 'remove', 'clean up', 'agents'],
      run: () => context.open('agents#working-copies'),
    });
    const cloud = button(
      'Project settings',
      () => context.open('projects#project-settings-cloud'),
      { id: 'settings-cloud-runs' },
    );
    const improve = button(
      'Improve Ariadne…',
      () => context.commands.run('improve.open'),
      { id: 'settings-improve' },
    );
    root.append(
      el(
        'div',
        { className: 'settings-field' },
        el('label', {
          htmlFor: limit.select.id,
          textContent: 'Queued runs at a time',
        }),
        limit.select,
      ),
      el('p', {
        className: 'settings-intro',
        textContent:
          'Improve Ariadne runs an agent on your copy of Ariadne’s source. It asks for that folder the first time and keeps it.',
      }),
      el('div', { className: 'settings-actions' }, improve),
      el('p', {
        className: 'settings-intro',
        textContent:
          'Whether a project may send Claude Code runs to claude.ai and Codex runs to Codex Cloud is set for each project, under Cloud runs in its settings.',
      }),
      el('div', { className: 'settings-actions' }, cloud),
      copies.element,
    );
    return {
      show() {
        limit.load();
        copies.show();
      },
      hide() {
        limit.disable();
        copies.hide();
      },
      setConnected: (connected) => {
        if (!connected) {
          limit.disable();
          copies.offline();
        }
      },
    };
  },
};
