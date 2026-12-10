// Seeds 5,000 pages and 5,000 tasks into a fresh desktop app, then times
// how long the page tree, the task list and the task table take to open and
// how smoothly each scrolls (issue #472). Build the app first
// (`pnpm --filter @ariadne/desktop build`) and run it under a display
// (`xvfb-run` on Linux):
//
//   node scripts/benchmark-lists.mjs
//
// Playwright is not a dependency of the repository. The script loads it from
// the folder `PLAYWRIGHT_FROM` names (a `node_modules` that holds it, for
// example the global one), or else from the repository.
/* global document, getComputedStyle, performance, requestAnimationFrame, window -- the functions handed to `evaluate` run in the app's window */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PAGES = 5000;
const TASKS = 5000;
/** The issue's bar for opening a view, in milliseconds. */
const OPEN_BUDGET = 300;
/** Scrolling stutters when frames take longer than this, in milliseconds. */
const FRAME_BUDGET = { p95: 34, max: 100 };
/** Pixels scrolled each frame: about 12,000 a second. */
const SCROLL_STEP = 200;

const repo = path.resolve(import.meta.dirname, '..');
const desktop = path.join(repo, 'apps/desktop');
const from = process.env.PLAYWRIGHT_FROM
  ? path.join(path.resolve(process.env.PLAYWRIGHT_FROM), 'noop.js')
  : import.meta.filename;
const { _electron } = createRequire(from)('playwright');
const electron = createRequire(path.join(desktop, 'package.json'))('electron');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `bench-${name}-`));
const app = await _electron.launch({
  executablePath: electron,
  args: [desktop, `--user-data-dir=${temp('profile')}`],
  env: {
    ...process.env,
    ARIADNE_DATA_DIR: temp('data'),
    ARIADNE_MCP_PORT: '0',
  },
});
const failures = [];
const report = (ok, line) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
  if (!ok) failures.push(line);
};

try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForSelector('#new-page:not([disabled])', { timeout: 30000 });

  console.log(`Seeding ${PAGES} pages and ${TASKS} tasks…`);
  await page.evaluate(seed, { pages: PAGES, tasks: TASKS });

  // The page tree, as the app draws it on start.
  await page.reload();
  const treeAt = await page.evaluate(() => {
    const start = performance.timing.domContentLoadedEventStart;
    return new Promise((resolve) => {
      const check = () => {
        if (document.querySelector('#page-tree [role="treeitem"]')) {
          requestAnimationFrame(() => resolve(Date.now() - start));
        } else requestAnimationFrame(check);
      };
      check();
    });
  });
  report(
    treeAt < OPEN_BUDGET,
    `page tree shows ${PAGES} pages ${treeAt} ms after the window's script starts`,
  );
  await scrolls(page, 'page tree', '#page-tree');

  for (const layout of ['list', 'table']) {
    const opened = await openTasks(page, layout);
    report(
      opened < OPEN_BUDGET,
      `task ${layout} opens with ${TASKS} tasks in ${opened} ms`,
    );
    await scrolls(page, `task ${layout}`, '#tasks');
  }
} finally {
  await app.close();
}
if (failures.length > 0) {
  console.log(`\n${failures.length} over budget.`);
  process.exitCode = 1;
}

/** Runs in the window: creates the pages (two levels deep) and tasks. */
async function seed({ pages, tasks }) {
  const call = (method, params) => window.ariadne.call(method, params);
  const batch = async (count, make) => {
    for (let at = 0; at < count; at += 50) {
      const size = Math.min(50, count - at);
      await Promise.all(Array.from({ length: size }, (_, i) => make(at + i)));
    }
  };
  const parents = await Promise.all(
    Array.from({ length: pages / 50 }, (_, at) =>
      call('pages.create', { parentId: null, title: `Level ${at + 1}` }),
    ),
  );
  await batch(pages - parents.length, (at) =>
    call('pages.create', {
      parentId: parents[at % parents.length].id,
      title: `Room ${at + 1}`,
    }),
  );
  const statuses = ['todo', 'doing', 'done'];
  await batch(tasks, (at) =>
    call('tasks.create', {
      title: `Fix bug ${at + 1} in the level editor`,
      status: statuses[at % 3],
    }),
  );
}

/**
 * Opens the task view in `layout` in a freshly loaded window, and returns
 * the milliseconds from the click until the tasks are painted.
 */
async function openTasks(page, layout) {
  // The Tasks button toggles: press it only from another view.
  if (await page.locator('#tasks').isHidden()) {
    await page.locator('#open-tasks').click();
  }
  await page.locator(`#tasks button[data-layout="${layout}"]`).click();
  await page.reload();
  // The window opens the last page on start; wait for it, so it doesn't
  // take the place of the tasks.
  await page.waitForSelector('#page-tree .row.selected');
  return page.evaluate((layout) => {
    const rows =
      layout === 'list'
        ? '.task-status li.task'
        : '.task-table tbody tr[data-id]';
    const start = performance.now();
    document.querySelector('#open-tasks').click();
    return new Promise((resolve) => {
      const check = () => {
        if (document.querySelector(rows)?.checkVisibility()) {
          requestAnimationFrame(() =>
            resolve(Math.round(performance.now() - start)),
          );
        } else requestAnimationFrame(check);
      };
      check();
    });
  }, layout);
}

/**
 * Scrolls what holds `selector` down by `SCROLL_STEP` pixels a frame, a
 * fast flick of the wheel, timing every frame.
 */
async function scrolls(page, name, selector) {
  const frames = await page.evaluate(
    async ({ selector, step }) => {
      let scroller = document.querySelector(selector);
      while (
        scroller &&
        !/auto|scroll/.test(getComputedStyle(scroller).overflowY)
      ) {
        scroller = scroller.parentElement;
      }
      // An ancestor that only scrolls sideways reports overflow-y: auto too.
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement;
      }
      if (!scroller) throw new Error(`Nothing scrolls around ${selector}`);
      const times = [];
      let last = performance.now();
      scroller.scrollTop = 0;
      for (let frame = 0; frame < 200; frame += 1) {
        scroller.scrollTop += step;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    },
    { selector, step: SCROLL_STEP },
  );
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0);
  const max = Math.round(sorted.at(-1) ?? 0);
  report(
    p95 <= FRAME_BUDGET.p95 && max <= FRAME_BUDGET.max,
    `${name} scrolls in ${frames.length} frames: 95% within ${p95} ms, slowest ${max} ms`,
  );
}
