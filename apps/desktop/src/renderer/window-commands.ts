import type { RunsTarget } from './runs/runs-view.ts';
import { addSampleCommand } from './sample/sample-command.ts';
import { $, type Shell } from './shell.ts';

export interface WindowCommandActions {
  /** Ctrl+J: the assistant panel beside a page, the Assistant view elsewhere. */
  toggleAssistant(): void;
  /** Shows the tasks, or task `id` with its title focused for `title`. */
  showTasks(id?: string, focus?: 'title'): void;
  showRuns(target?: RunsTarget): void;
}

/**
 * The palette commands for what the main window itself switches between:
 * the assistant (Ctrl+J), the tasks, a new task and a new agent run. Views and
 * sidebar parts add their own commands where they are made.
 */
export function addWindowCommands(
  shell: Shell,
  { toggleAssistant, showTasks, showRuns }: WindowCommandActions,
): void {
  const mainArea = $('main');
  const enabled = () => shell.connected;

  /**
   * Adds an untitled task to the chosen project and opens it to type its
   * title, unless the user went elsewhere meanwhile.
   */
  function newTask(): void {
    const { openSequence } = shell;
    const view = mainArea.dataset.view;
    shell.run(
      shell.api
        .call('tasks.create', { projectId: shell.selectedProject ?? null })
        .then((task) => {
          const stayed = mainArea.dataset.view === view;
          if (stayed && openSequence === shell.openSequence) {
            showTasks(task.id, 'title');
          }
        }),
    );
  }

  addSampleCommand(shell);
  shell.commands.add(
    {
      id: 'assistant.toggle',
      title: 'Ask the assistant',
      keywords: ['ai', 'chat', 'question', 'panel'],
      key: 'j',
      enabled,
      run: toggleAssistant,
    },
    {
      id: 'tasks.open',
      title: 'Open Tasks',
      keywords: ['go', 'show', 'view'],
      enabled,
      run: () => showTasks(),
    },
    {
      id: 'tasks.new',
      title: 'New task',
      keywords: ['create', 'add', 'todo'],
      enabled,
      run: newTask,
    },
    {
      id: 'runs.start',
      title: 'Start an agent run',
      keywords: ['new', 'claude', 'codex', 'gemini', 'copilot'],
      enabled,
      // Without a chosen project the form keeps what was picked in it.
      run: () => {
        const projectId = shell.selectedProject;
        showRuns(projectId ? { start: { projectId, prompt: '' } } : undefined);
      },
    },
  );
}
