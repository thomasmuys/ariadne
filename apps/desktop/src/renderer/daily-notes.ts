import { didAction } from './tips/actions.ts';
import { outsideArchived } from './archived-projects.ts';
import { dailyTitle, firstEmptyLine, localDay } from './daily-note.ts';
import { createDailyPanel } from './daily-panel.ts';
import { createTodayRow } from './today/today-row.ts';
import { createTodaySection } from './today/today-section.ts';
import { everyMidnight } from './midnight.ts';
import { $, type Shell } from './shell.ts';

export interface DailyNotes {
  /** Shows the daily bar and tasks when the open page is a daily note. */
  render(): void;
  hide(): void;
}

/** Daily notes: today's note on Ctrl+D, and the bar above a daily note. */
export function createDailyNotes(shell: Shell): DailyNotes {
  const { api, run } = shell;
  const mainArea = $('main');
  const todayButton = $<HTMLButtonElement>('#open-today');

  const openPage = (id: string) => {
    shell.focusedId = id;
    shell.showPages(id);
    run(shell.openPage(id));
  };
  const todayList = createTodaySection({
    className: 'daily-today',
    api,
    tasks: () => shell.taskList,
    ready: () => shell.tasksReady,
    today: () => localDay(),
    take: (changed) => shell.takeTasks(changed),
    reload: () => shell.loadTasks(),
    openTask: (id) => shell.showTasks(id),
    openTasks: () => shell.showTasks(),
    onError: (error) => shell.showError(error),
  });
  const todayRow = createTodayRow(todayButton, {
    add: (id) =>
      run(
        api
          .call('tasks.changeMany', {
            ids: [id],
            change: { field: 'today', on: true, day: localDay() },
          })
          .then(({ changed }) => {
            shell.takeTasks(changed);
            // One already there for today keeps its place, unchanged.
            const task = changed.find((t) => t.id === id);
            if (task) shell.showNotice(`${task.key} added to Today.`);
          }),
      ),
  });
  const dailyPanel = createDailyPanel({
    root: $('#daily'),
    api,
    openTask: (id) => shell.showTasks(id),
    openPage,
    goTo: (note) => openPage(note.pageId),
    openToday: () => run(openToday()),
    openTasks: () => shell.showTasks(),
    today: todayList,
    onError: (error) => shell.showError(error),
  });

  function renderDaily(): void {
    todayRow.render(shell.taskList, localDay());
    const { current, dailyNotes } = shell;
    const note = current && dailyNotes.find((n) => n.pageId === current.id);
    if (!note) {
      dailyPanel.hide();
      return;
    }
    dailyPanel.show({
      day: note.date,
      today: localDay(),
      notes: dailyNotes,
      // Like Home: tasks of archived projects stay out.
      tasks: outsideArchived(shell.taskList, shell.archivedProjects),
      tasksReady: shell.tasksReady,
    });
  }

  let openingToday = false;

  /** Opens today's note, which the host makes from the template if missing. */
  async function openToday(): Promise<void> {
    if (!shell.connected || openingToday) return;
    // One at a time, so holding Ctrl+D doesn't send a call per repeat.
    openingToday = true;
    // A refresh meanwhile must not open some other page itself.
    shell.opening += 1;
    try {
      const date = localDay();
      // Anything the user opens meanwhile wins over this note.
      const asked = shell.opens.last();
      const view = mainArea.dataset.view;
      // The day's lists should be current, whatever changed meanwhile.
      void shell.loadTasks().catch(() => undefined);
      const { page, created } = await api.call('daily.open', {
        date,
        title: dailyTitle(date),
      });
      // A new note may come with a new Daily notes page: list both.
      if (created || !shell.dailyNotes.some((n) => n.pageId === page.id)) {
        await shell.refresh();
      }
      if (asked.stale() || mainArea.dataset.view !== view) {
        return;
      }
      shell.focusedId = page.id;
      shell.renderTree();
      shell.showPages(page.id);
      await shell.openPage(page.id);
      renderDaily();
      const opened = shell.current;
      if (created && opened?.id === page.id) {
        opened.editor.commands.focus(firstEmptyLine(opened.editor.state.doc));
      }
    } finally {
      shell.opening -= 1;
      openingToday = false;
    }
  }

  todayButton.addEventListener('click', () => {
    didAction('row:today');
    run(openToday());
  });
  shell.commands.add({
    id: 'today.open',
    title: 'Open Today',
    keywords: ['daily', 'note', 'journal'],
    key: 'd',
    enabled: () => shell.connected,
    run: () => run(openToday()),
  });
  // Left open overnight, the note that counts as today changes.
  window.addEventListener('focus', renderDaily);
  everyMidnight(renderDaily);

  return { render: renderDaily, hide: () => dailyPanel.hide() };
}
