// The benchmark's walk through the big database (#998): open its table,
// filter, sort and scroll it, set a property on 1,000 rows at once, and
// show it as a board (#909), each against its budget.
/* global document, performance, requestAnimationFrame -- the functions handed to `evaluate` run in the app's window */
import { BUDGETS } from './report.mjs';
import { openPage, REPEATS, SLOW_MS, step, times } from './steps.mjs';
import { scrollFrames, shown } from './window.mjs';

const TABLE = '#database-table';
export const ROWS = `${TABLE} tbody tr[data-id]`;
/** The grid, whose `aria-rowcount` counts its rows and header. */
const GRID = `${TABLE} [role="grid"]`;
/** Its number property: row `at` holds `(at × 37) mod 1000`. */
const NUMBER = 'Property 2';
/** Its status property, which the board groups by. */
const STATUS = 'Property 5';
/** A card on the board, drawn once the board shows the rows. */
const CARD = `${TABLE} .db-board .db-card`;
/** Its checkbox property, which the bulk edit ticks and unticks. */
const CHECKBOX = 'Property 7';
/** Below this, the number keeps 1 row in 5: 1,000 of the 5,000. */
const FEW = 200;

const rowCount = (window) =>
  window.evaluate(
    (grid) => document.querySelector(grid)?.getAttribute('aria-rowcount'),
    GRID,
  );

/**
 * Milliseconds from asking the host for `settings` until the table shows
 * `ready.rows` rows, or a first row other than `ready.firstNot`.
 */
async function viewTime({ window, agent }, view, settings, ready) {
  await window.evaluate(() => {
    globalThis.benchmarkAsked = performance.now();
  });
  const asked = agent.call('databases.updateView', { id: view.id, settings });
  const time = await window.evaluate(
    ({ grid, rows, ready, wait }) =>
      new Promise((resolve, reject) => {
        const holds = () =>
          ready.rows === undefined
            ? document.querySelector(rows)?.dataset.id !== ready.firstNot
            : document.querySelector(grid)?.getAttribute('aria-rowcount') ===
              String(ready.rows + 1);
        const check = () => {
          const passed = performance.now() - globalThis.benchmarkAsked;
          if (holds())
            requestAnimationFrame(() =>
              resolve(performance.now() - globalThis.benchmarkAsked),
            );
          else if (passed > wait)
            reject(new Error(`the table did not change within ${wait} ms`));
          else requestAnimationFrame(check);
        };
        check();
      }),
    { grid: GRID, rows: ROWS, ready, wait: SLOW_MS },
  );
  await asked;
  return time;
}

/**
 * Milliseconds from asking the host to show the view as a board grouped by
 * `status` until its first cards are drawn.
 */
async function boardTime({ window, agent }, view, status) {
  await window.evaluate(() => {
    globalThis.benchmarkAsked = performance.now();
  });
  const settings = { ...view.settings, layout: 'board', groupBy: status.id };
  const asked = agent.call('databases.updateView', { id: view.id, settings });
  await shown(window, CARD);
  const time = await window.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          resolve(performance.now() - globalThis.benchmarkAsked),
        ),
      ),
  );
  await asked;
  return time;
}

/** Ticks or unticks `checkbox` on every selected row from the bar's menu. */
function tickTime(window, checkbox, ticked) {
  return window.evaluate(
    ({ rows, name, id, ticked, wait }) => {
      const item = [
        ...document.querySelectorAll('.menu-floating [role="menuitem"]'),
      ].find((each) => each.textContent.trim() === name);
      if (!item) throw new Error(`No ${name} in the menu`);
      const done = () => {
        const bar = document.querySelector('.db-bulk-bar [aria-disabled]');
        const cells = [
          ...document.querySelectorAll(
            `${rows}[aria-selected="true"] .db-cell[data-column="${id}"]`,
          ),
        ];
        return (
          bar?.getAttribute('aria-disabled') === 'false' &&
          cells.length > 0 &&
          cells.every((cell) => cell.getAttribute('aria-checked') === ticked)
        );
      };
      const begun = performance.now();
      item.click();
      return new Promise((resolve, reject) => {
        const check = () => {
          if (done())
            requestAnimationFrame(() => resolve(performance.now() - begun));
          else if (performance.now() - begun > wait)
            reject(new Error(`the rows did not change within ${wait} ms`));
          else requestAnimationFrame(check);
        };
        check();
      });
    },
    {
      rows: ROWS,
      name: checkbox.name,
      id: checkbox.id,
      ticked: String(ticked),
      wait: SLOW_MS,
    },
  );
}

/** The table shows `rows` rows. */
const showsRows = (rows) => ({ rows });
/** The first row shown is no longer row `id`. */
const firstIsNot = (id) => ({ firstNot: id });

async function openTable(context, seeded) {
  const { window, report } = context;
  const rows = seeded.sizes.databaseRows;
  const name = `open a database of ${rows} rows and ${seeded.sizes.databaseProperties} properties`;
  await step(report, 'open.database', name, async () => {
    const samples = await times(REPEATS, async () => {
      await openPage(window, seeded.pageTitles[0]);
      return openPage(window, seeded.titles.database, { ready: ROWS });
    });
    report.time('open.database', name, samples, BUDGETS.openView);
  });
}

async function filterAndSort(context, view, number) {
  const { window, report, rows } = context;
  const few = { property: number.id, operator: 'less_than', value: FEW };
  const filtered = { ...view.settings, filter: { join: 'and', items: [few] } };
  const name = `filter the database to ${rows / 5} rows`;
  await step(report, 'database.filter', name, async () => {
    const samples = await times(REPEATS, async () => {
      await viewTime(context, view, view.settings, showsRows(rows));
      return viewTime(context, view, filtered, showsRows(rows / 5));
    });
    report.time('database.filter', name, samples, BUDGETS.openView);
  });
  const sorted = `sort the database's ${rows} rows by a number`;
  await viewTime(context, view, view.settings, showsRows(rows));
  await step(report, 'database.sort', sorted, async () => {
    const samples = await times(REPEATS, async (at) => {
      const first = await window.evaluate(
        (rows) => document.querySelector(rows)?.dataset.id,
        ROWS,
      );
      // Row 1 holds the lowest number: start the other way, so it moves.
      const direction = at % 2 ? 'ascending' : 'descending';
      const sorts = [{ property: number.id, direction }];
      return viewTime(
        context,
        view,
        { ...view.settings, sorts },
        firstIsNot(first),
      );
    });
    report.time('database.sort', sorted, samples, BUDGETS.openView);
  });
  await step(report, 'scroll.database', 'scroll the database', async () => {
    report.frames(
      'scroll.database',
      'scroll the database',
      await scrollFrames(window, ROWS),
      BUDGETS.scrolling,
    );
  });
  await viewTime(context, view, filtered, showsRows(rows / 5));
}

/**
 * Picks every row shown with the header's box, then sets the checkbox on
 * all of them from the bar, until the host has answered and they show it.
 */
async function bulkEdit(context, checkbox) {
  const { window, report, rows } = context;
  const count = rows / 5;
  const name = `set a property on ${count} rows at once`;
  await step(report, 'database.bulkEdit', name, async () => {
    await window.click(`${TABLE} thead .db-select input`);
    await shown(window, '.db-bulk-bar');
    const samples = await times(REPEATS, async (at) => {
      await window.click('.db-bulk-bar button:has-text("Set property")');
      await shown(window, `.menu-floating [role="menuitem"]`);
      return tickTime(window, checkbox, at % 2 === 0);
    });
    report.time('database.bulkEdit', name, samples, BUDGETS.bulkEdit);
    await window.keyboard.press('Escape');
  });
}

/** Shows the database as a board grouped by its status, from its table. */
async function board(context, view, status) {
  const { report, rows } = context;
  const name = `show the database's ${rows} rows as a board`;
  await step(report, 'database.board', name, async () => {
    const samples = await times(REPEATS, async () => {
      await viewTime(context, view, view.settings, showsRows(rows));
      return boardTime(context, view, status);
    });
    report.time('database.board', name, samples, BUDGETS.openView);
  });
}

/** Opens the big database, filters, sorts and scrolls it, changes many rows and shows it as a board. */
export async function databaseTour(context, seeded) {
  const { agent, window } = context;
  const rows = seeded.sizes.databaseRows;
  await openPage(window, seeded.titles.database, { ready: ROWS });
  const { properties } = await agent.call('databases.table', {
    id: seeded.databaseId,
  });
  const number = properties.find((p) => p.name === NUMBER);
  const checkbox = properties.find((p) => p.name === CHECKBOX);
  const status = properties.find((p) => p.name === STATUS);
  let [view] = await agent.call('databases.views', {
    databaseId: seeded.databaseId,
  });
  view ??= await agent.call('databases.createView', {
    databaseId: seeded.databaseId,
    name: 'Table',
  });
  const tour = { ...context, rows };
  await openTable(context, seeded);
  if (Number(await rowCount(window)) !== rows + 1) {
    throw new Error(`The database shows ${await rowCount(window)} rows`);
  }
  await filterAndSort(tour, view, number);
  await bulkEdit(tour, checkbox);
  await board(tour, view, status);
  await viewTime(tour, view, view.settings, showsRows(rows));
}
