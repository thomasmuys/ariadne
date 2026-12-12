// The benchmark's walk through the views: each opens against its budget
// in #651.
/* global document -- the functions handed to `evaluate` run in the app's window */
import { BUDGETS } from './report.mjs';
import {
  EDITOR,
  goHome,
  openPage,
  REPEATS,
  SLOW_MS,
  step,
  tasksLayout,
  times,
} from './steps.mjs';
import { openTime, shown } from './window.mjs';

/** A view's sidebar row against the view budget, opened from Home. */
async function openView(context, { id, name, click, ready, before, prepare }) {
  const { window, report } = context;
  await step(report, id, `open ${name}`, async () => {
    await prepare?.();
    const samples = await times(REPEATS, async () => {
      await (before ?? goHome)(window);
      return openTime(window, { click, ready });
    });
    report.time(id, `open ${name}`, samples, BUDGETS.openView);
  });
}

const TASK_LAYOUTS = {
  list: '#tasks li.task',
  board: '#tasks .task-card',
  table: '#tasks .task-db-table tbody tr[data-id]',
  calendar: '#tasks .calendar-event',
};

async function views(context) {
  const { window } = context;
  await window.click('#all-projects');
  await openView(context, {
    id: 'open.home',
    name: 'Home',
    click: '#open-home',
    ready: '#home .home-capture-text',
    before: async () => {
      await window.click('#open-tasks');
      await shown(window, '#tasks');
    },
  });
  for (const [layout, ready] of Object.entries(TASK_LAYOUTS)) {
    await openView(context, {
      id: `open.tasks.${layout}`,
      name: `tasks ${layout} with every task`,
      click: '#open-tasks',
      ready,
      prepare: () => tasksLayout(window, layout, ready),
    });
  }
  await tasksLayout(window, 'list', TASK_LAYOUTS.list);
  for (const [name, label, ready] of [
    ['runs', 'agent runs', '#runs .runs-item'],
    ['chat', 'the assistant', '#chat .chat-item'],
    ['mail', 'mail', '#mail .mail-item'],
    ['calendar', 'the calendar', '#calendar .time-event'],
  ]) {
    await openView(context, {
      id: `open.${name}`,
      name: label,
      click: `#open-${name}`,
      ready,
    });
  }
}

/** The run with the most events, opened from a short one, until its result shows. */
async function longRun({ window, report }) {
  await step(
    report,
    'open.run',
    'open the run with the most events',
    async () => {
      await window.click('#open-runs');
      await shown(window, '#runs .runs-item');
      const samples = await times(REPEATS, async () => {
        // A short run first, shown in full, so the long one replaces it.
        const short = '#runs .runs-list li:nth-child(2) .runs-item';
        await window.click(short);
        await window.waitForFunction(
          (short) =>
            document.querySelector('#runs .run-title')?.textContent ===
              document.querySelector(`${short} .runs-item-title`)
                ?.textContent && document.querySelector('#runs .run-result'),
          short,
          { timeout: SLOW_MS, polling: 'raf' },
        );
        return openTime(window, {
          click: '#runs .runs-list li:first-child .runs-item',
          ready: '#runs .run-result',
          changed: '#runs .run-title',
          wait: SLOW_MS,
        });
      });
      report.time(
        'open.run',
        'open the run with the most events',
        samples,
        BUDGETS.openView,
      );
    },
  );
}

async function sidebarViews(context, seeded) {
  const { window, report } = context;
  await openView(context, {
    id: 'open.projectFiles',
    name: 'a project with its linked folders',
    click: '#open-project-home',
    ready: '#project-home .file-roots .file-item',
    prepare: () =>
      window.click(
        `#rail-projects [aria-label="${seeded.titles.filesProject}"]`,
      ),
  });
  await window.click('#all-projects');
  await step(report, 'open.trash', 'open the trash', async () => {
    const samples = await times(REPEATS, async () => {
      const open = await window.evaluate(
        () => document.querySelector('#trash').open,
      );
      if (open) await window.click('#trash summary');
      return openTime(window, {
        click: '#trash summary',
        ready: '#trash .trash-item',
      });
    });
    report.time('open.trash', 'open the trash', samples, BUDGETS.openView);
    await window.click('#trash summary');
  });
  await step(report, 'open.history', 'open page history', async () => {
    await openPage(window, seeded.pageTitles[0]);
    const samples = await times(REPEATS, async (at) => {
      if (at > 0) {
        await window.click('#history .history-back');
        await shown(window, EDITOR);
      }
      return openTime(window, {
        click: '#open-history',
        ready: '#history .history-list li',
      });
    });
    report.time('open.history', 'open page history', samples, BUDGETS.openView);
    await window.click('#history .history-back');
  });
}

async function pages({ window, report }, seeded) {
  const titles = seeded.pageTitles;
  await step(report, 'open.page', 'open a page', async () => {
    // Each from another page: history left the first one open.
    const samples = await times(REPEATS, (at) =>
      openPage(window, titles[(at + 1) % titles.length]),
    );
    report.time('open.page', 'open a page', samples, BUDGETS.openPage);
  });
  await step(report, 'imagesLoaded', 'images of a page loaded', async () => {
    // The first open, before the images are in the window's cache.
    const opened =
      Date.now() - (await openPage(window, seeded.titles.imagesPage));
    await window.waitForFunction(
      () => {
        const images = [...document.querySelectorAll('#editor img')];
        return (
          images.length > 0 &&
          images.every((image) => image.complete && image.naturalWidth > 0)
        );
      },
      undefined,
      { timeout: SLOW_MS, polling: 'raf' },
    );
    report.note(
      'imagesLoaded',
      `all ${seeded.sizes.imagesPerPage} images of a page shown, after opening it`,
      Date.now() - opened,
      'ms',
    );
  });
  for (const [id, name, title, budget] of [
    [
      'open.longPage',
      `open the page of ${seeded.sizes.longPageParagraphs} paragraphs`,
      seeded.titles.longPage,
      BUDGETS.openLongPage,
    ],
    [
      'open.imagesPage',
      `open a page of ${seeded.sizes.imagesPerPage} images, to its text`,
      seeded.titles.imagesPage,
      BUDGETS.openPage,
    ],
  ]) {
    await step(report, id, name, async () => {
      const samples = await times(REPEATS, async (at) => {
        await openPage(window, titles[(at + 2) % titles.length]);
        return openPage(window, title);
      });
      report.time(id, name, samples, budget);
    });
  }
}

/** Opens every view, the long run, the trash, history and pages. */
export async function viewsTour(context, seeded) {
  await views(context);
  await longRun(context);
  await sidebarViews(context, seeded);
  await pages(context, seeded);
}
