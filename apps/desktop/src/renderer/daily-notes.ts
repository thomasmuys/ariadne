import {
  createDailyPanel,
  dailyTitle,
  firstEmptyLine,
  localDay,
} from './daily-note.ts';
import { $, commandKey, type Shell } from './shell.ts';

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

  const dailyPanel = createDailyPanel({
    root: $('#daily'),
    openTask: (id) => shell.showTasks(id),
    goTo: (note) => {
      shell.focusedId = note.pageId;
      shell.showPages(note.pageId);
      run(shell.openPage(note.pageId));
    },
    openToday: () => run(openToday()),
    openTasks: () => shell.showTasks(),
  });

  function renderDaily(): void {
    const { current, dailyNotes } = shell;
    const note = current && dailyNotes.find((n) => n.pageId === current?.id);
    if (!note) {
      dailyPanel.hide();
      return;
    }
    dailyPanel.show({
      day: note.date,
      today: localDay(),
      notes: dailyNotes,
      tasks: shell.taskList,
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
      const sequence = shell.openSequence;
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
      if (sequence !== shell.openSequence || mainArea.dataset.view !== view) {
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

  todayButton.addEventListener('click', () => run(openToday()));
  document.addEventListener('keydown', (event) => {
    if (
      commandKey(event) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'd'
    ) {
      event.preventDefault();
      run(openToday());
    }
  });
  // Left open overnight, the note that counts as today changes.
  window.addEventListener('focus', renderDaily);
  (function atMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    setTimeout(
      () => {
        renderDaily();
        atMidnight();
      },
      next.getTime() - now.getTime() + 1000,
    );
  })();

  return { render: renderDaily, hide: () => dailyPanel.hide() };
}
