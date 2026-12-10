import { isRunLive, type AgentRun } from '@ariadne/contracts';
import { agentLabel, runBadge } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';

export interface RunHeader {
  readonly element: HTMLElement;
  render(run: AgentRun): void;
  /** The run is not known yet: says it is on its way. */
  loading(): void;
  failed(): void;
  setConnected(): void;
}

interface RunHeaderOptions {
  context: RunsContext;
  /** Opens a run's task in the task view. */
  openTask?: ((id: string) => void) | undefined;
  /** A task's key and title, if the window knows the task. */
  taskOf?:
    ((id: string) => { key: string; title: string } | undefined) | undefined;
  /** The run the host sent back once stopped. */
  runChanged(run: AgentRun): void;
}

/** The shown run's title, agent, folder, task, status and Stop button. */
export function createRunHeader({
  context,
  openTask,
  taskOf,
  runChanged,
}: RunHeaderOptions): RunHeader {
  const title = el('h2', { className: 'run-title' });
  // Announced as it changes: working, needs your answer, done.
  const status = el('span', { className: 'run-status' });
  status.setAttribute('role', 'status');
  const folder = el('p', { className: 'run-folder' });
  // The task the run is for, opening it in the task view.
  const task = el('button', { type: 'button', className: 'run-task' });
  task.hidden = true;
  task.addEventListener('click', () => {
    const id = task.dataset['taskId'];
    if (id) openTask?.(id);
  });
  const stop = el('button', {
    type: 'button',
    className: 'run-stop',
    textContent: 'Stop',
  });
  stop.addEventListener('click', () => {
    const id = context.selected;
    if (!id) return;
    stop.disabled = true;
    context.api
      .call('runs.stop', { id })
      .then(runChanged)
      .catch(context.onError)
      .finally(() => (stop.disabled = !context.connected));
  });
  const element = el(
    'header',
    { className: 'run-head' },
    el('div', { className: 'run-head-text' }, title, folder, task),
    status,
    stop,
  );

  return {
    element,
    render(run) {
      title.textContent = run.title;
      folder.textContent = [
        agentLabel(run),
        run.folder,
        ...(run.branch ? [`branch ${run.branch}`] : []),
      ].join(' · ');
      task.hidden = !run.taskId || !openTask;
      if (run.taskId) {
        const known = taskOf?.(run.taskId);
        task.dataset['taskId'] = run.taskId;
        task.textContent = known
          ? `For task ${known.key}: ${known.title || 'Untitled'}`
          : 'Open its task';
      }
      const badge = runBadge(run);
      status.textContent = badge.text;
      status.className = `run-status ${badge.className}`;
      stop.hidden = !isRunLive(run.status) && run.status !== 'queued';
      stop.textContent = run.status === 'queued' ? 'Remove from queue' : 'Stop';
    },
    loading() {
      title.textContent = 'Loading…';
      status.textContent = '';
    },
    failed() {
      title.textContent = 'This run could not be loaded.';
    },
    setConnected() {
      stop.disabled = !context.connected;
    },
  };
}
