// Helpers the benchmark's tours share.
/* global document -- the functions handed to `evaluate` run in the app's window */
import { openTime, shown } from './window.mjs';

/** Each time is measured this often and the median kept. */
export const REPEATS = 5;
export const EDITOR = '#editor .ProseMirror';
/** Long enough to get a number for a view far over its budget. */
export const SLOW_MS = 120_000;

export const times = async (count, measure) => {
  const samples = [];
  for (let at = 0; at < count; at++) samples.push(await measure(at));
  return samples;
};

/** Runs `measure`, and reports a miss when it breaks. */
export async function step(report, id, name, measure) {
  try {
    await measure();
  } catch (error) {
    report.fail(id, name, error);
  }
}

export async function goHome(window) {
  await window.click('#open-home');
  await shown(window, '#home .home-capture-text');
}

/** Opens the search palette from the sidebar, wherever focus is. */
export async function openPalette(window) {
  await window.click('#open-search');
  await shown(window, '#palette-input');
}

/**
 * Opens a page from the search palette and waits for its text, or for
 * what `ready` names (a database's rows).
 */
export async function openPage(window, title, { ready } = {}) {
  await openPalette(window);
  await window.fill('#palette-input', title);
  // Other pages can match the same words: choose the one with this title.
  const hit = await window.waitForFunction(
    (title) =>
      [
        ...document.querySelectorAll('#palette-results [data-kind="page"]'),
      ].find((row) => row.querySelector('.hit-title')?.textContent === title)
        ?.id,
    title,
    { polling: 'raf' },
  );
  return openTime(window, {
    mousedown: `#${await hit.jsonValue()}`,
    ready: ready ?? `${EDITOR} p`,
    changed: ready ? undefined : `${EDITOR} p`,
    title,
  });
}

/** Shows the tasks in `layout`, which they keep when opened again. */
export async function tasksLayout(window, layout, ready) {
  // The Tasks row toggles: press it only from another view.
  if (await window.locator('#tasks').isHidden())
    await window.click('#open-tasks');
  await window.click(`#tasks button[data-layout="${layout}"]`);
  await shown(window, ready);
}
