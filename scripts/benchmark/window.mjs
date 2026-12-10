// Timings taken inside the app's window. The functions handed to
// `evaluate` run there, so they use only what the window has.
/* global document, getComputedStyle, MouseEvent, MutationObserver, performance, requestAnimationFrame, setTimeout -- the functions handed to `evaluate` run in the app's window */

/** How long one wait for something on screen may take, in milliseconds. */
const WAIT_MS = 15_000;
/** Pixels scrolled each frame: about 12,000 a second, a fast flick. */
const SCROLL_STEP = 200;

/**
 * Clicks `click` (or presses the mouse on `mousedown`) and returns
 * the milliseconds until `ready` is on screen and the frame after it is
 * drawn. With `changed`, the text there must also differ from before (a
 * page's text after another page's); with `title`, the page title must be
 * that. Gives up after `wait` milliseconds.
 */
export function openTime(window, options) {
  return window.evaluate(
    ({ click, mousedown, ready, changed, title, wait }) => {
      const text = () =>
        changed ? (document.querySelector(changed)?.textContent ?? '') : '';
      const before = text();
      const isReady = () =>
        document.querySelector(ready)?.checkVisibility() &&
        (!changed || text() !== before) &&
        (title === undefined ||
          document.querySelector('#page-title')?.value === title);
      const at = click ?? mousedown;
      const target = document.querySelector(at);
      if (!target) throw new Error(`Nothing at ${at}`);
      const start = performance.now();
      if (click) target.click();
      else {
        target.dispatchEvent(
          new MouseEvent('mousedown', {
            button: 0,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
      return new Promise((resolve, reject) => {
        const check = () => {
          if (isReady()) {
            requestAnimationFrame(() => resolve(performance.now() - start));
          } else if (performance.now() - start > wait) {
            reject(new Error(`${ready} did not show within ${wait} ms`));
          } else requestAnimationFrame(check);
        };
        check();
      });
    },
    { wait: WAIT_MS, ...options },
  );
}

/** Waits until `selector` is on screen. */
export async function shown(window, selector, timeout = WAIT_MS) {
  await window.waitForFunction(
    (selector) => document.querySelector(selector)?.checkVisibility(),
    selector,
    { timeout, polling: 'raf' },
  );
}

/**
 * Starts recording keystrokes: for each key, the time from the key event
 * to the end of the frame drawn after it handled the key.
 */
export function recordKeys(window) {
  return window.evaluate(() => {
    const times = [];
    const onKey = (event) => {
      const at = event.timeStamp;
      requestAnimationFrame(() =>
        setTimeout(() => times.push(performance.now() - at)),
      );
    };
    document.addEventListener('keydown', onKey, true);
    globalThis.benchmarkKeys = () => {
      document.removeEventListener('keydown', onKey, true);
      return times;
    };
  });
}

/** Stops recording keystrokes and returns their times. */
export async function recordedKeys(window) {
  await window.waitForTimeout(100);
  return window.evaluate(() => globalThis.benchmarkKeys());
}

/** Types `text` a key at a time, as a quick typist would, and times each key. */
export async function typing(window, text) {
  await recordKeys(window);
  await window.keyboard.type(text, { delay: 40 });
  return recordedKeys(window);
}

/**
 * Presses `key` (or puts in `text` at once, as a paste does) and returns
 * the milliseconds until what `selector` holds changes and is drawn; with
 * `until`, once `until` is there too, and with `includes`, once its text
 * includes that.
 */
export async function keyTime(
  window,
  { key, text, selector, until, includes },
) {
  await window.evaluate(
    ({ selector, until, includes, wait }) => {
      globalThis.benchmarkChange = new Promise((resolve, reject) => {
        let start;
        const begin = (event) => {
          start ??= event.timeStamp;
        };
        for (const type of ['keydown', 'input']) {
          document.addEventListener(type, begin, { capture: true, once: true });
        }
        const done = () => {
          observer.disconnect();
          requestAnimationFrame(() => resolve(performance.now() - start));
        };
        const observer = new MutationObserver(() => {
          if (start === undefined) return;
          const target = document.querySelector(selector);
          if (until && !document.querySelector(until)) return;
          if (includes && !target.textContent.includes(includes)) return;
          done();
        });
        observer.observe(document.querySelector(selector), {
          childList: true,
          subtree: true,
          characterData: true,
        });
        setTimeout(() => {
          observer.disconnect();
          reject(
            new Error(`${until ?? selector} did not change within ${wait} ms`),
          );
        }, wait);
      });
    },
    { selector, until, includes, wait: WAIT_MS },
  );
  if (key) await window.keyboard.press(key);
  else await window.keyboard.insertText(text);
  return window.evaluate(() => globalThis.benchmarkChange);
}

/**
 * Waits in the window until an element at `selector` holds `text`, or
 * text that includes `includes`, and gives the wall-clock time it first
 * did, so a change made from outside can be timed.
 */
export function watchFor(window, { selector, text, includes }) {
  return window.evaluate(
    ({ selector, text, includes, wait }) => {
      globalThis.benchmarkSeen = new Promise((resolve, reject) => {
        const matches = (value) =>
          text === undefined ? value.includes(includes) : value.trim() === text;
        const holds = () =>
          [...document.querySelectorAll(selector)].some((element) =>
            // A field shows its value; a button's `value` is not its text.
            matches(
              ['INPUT', 'TEXTAREA'].includes(element.tagName)
                ? element.value
                : element.textContent,
            ),
          );
        const check = () => {
          if (holds()) requestAnimationFrame(() => resolve(Date.now()));
          else if (Date.now() - begun > wait) {
            reject(
              new Error(`"${text ?? includes}" did not show within ${wait} ms`),
            );
          } else requestAnimationFrame(check);
        };
        const begun = Date.now();
        check();
      });
    },
    { selector, text, includes, wait: WAIT_MS },
  );
}

export const seenAt = (window) =>
  window.evaluate(() => globalThis.benchmarkSeen);

/**
 * Scrolls what holds `selector` to the top, then down `SCROLL_STEP` pixels
 * a frame for `frames` frames, and returns every frame's time.
 */
export function scrollFrames(window, selector, frames = 200) {
  return window.evaluate(
    async ({ selector, step, frames }) => {
      let scroller = document.querySelector(selector);
      while (
        scroller &&
        !(
          /auto|scroll/.test(getComputedStyle(scroller).overflowY) &&
          scroller.scrollHeight > scroller.clientHeight
        )
      ) {
        scroller = scroller.parentElement;
      }
      if (!scroller) throw new Error(`Nothing scrolls around ${selector}`);
      const times = [];
      scroller.scrollTop = 0;
      let last = performance.now();
      for (let frame = 0; frame < frames; frame += 1) {
        scroller.scrollTop += step;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    },
    { selector, step: SCROLL_STEP, frames },
  );
}

/**
 * The milliseconds from the window's start until the sidebar lists pages
 * and Home takes input, read the moment it first holds.
 */
export async function startTime(window) {
  const handle = await window.waitForFunction(
    () =>
      document.querySelector('#page-tree [role="treeitem"]') &&
      document.querySelector('#home .home-capture-text')?.checkVisibility() &&
      !document.querySelector('#new-page').disabled &&
      performance.now(),
    undefined,
    { timeout: 60_000, polling: 'raf' },
  );
  return handle.jsonValue();
}
