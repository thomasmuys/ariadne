import nodeConsole from 'node:console';
import { afterAll, vi } from 'vitest';

/**
 * happy-dom never loads iframe pages in tests, and says so with a full stack
 * each time an embed is drawn. It writes to Node's own console, not Vitest's.
 * Drop only that message, so a passing run stays quiet and every other error
 * still shows.
 */
const IFRAME_DISABLED = 'Iframe page loading is disabled.';

function isDisabledIframe(value: unknown): boolean {
  return (
    value instanceof Error &&
    value.name === 'NotSupportedError' &&
    value.message.endsWith(IFRAME_DISABLED)
  );
}

// This file runs again before each test file in a shared worker: wrap once.
const QUIET = Symbol.for('ariadne.quietIframes');
if (!(QUIET in nodeConsole.error)) {
  const consoleError = nodeConsole.error.bind(nodeConsole);
  nodeConsole.error = Object.assign(
    (...args: unknown[]) => {
      if (!isDisabledIframe(args[0])) consoleError(...args);
    },
    { [QUIET]: true },
  );
}

/**
 * happy-dom has no popover API, which the app's pickers open their menus
 * with (`renderer/picker/`). In tests a shown popover is simply in the DOM.
 */
if (
  typeof HTMLElement !== 'undefined' &&
  !('showPopover' in HTMLElement.prototype)
) {
  Object.assign(HTMLElement.prototype, {
    showPopover() {},
    hidePopover() {},
  });
}

/**
 * happy-dom's document has no `compatMode`, so KaTeX (equations in pages)
 * takes it for quirks mode and refuses to draw. The app's windows all have
 * a doctype, so say what a browser would.
 */
if (
  typeof document !== 'undefined' &&
  (document.compatMode as string | undefined) === undefined
) {
  // The page's own document class: the global `Document` is another one.
  Object.defineProperty(Object.getPrototypeOf(document), 'compatMode', {
    get: () => 'CSS1Compat',
    configurable: true,
  });
}

/**
 * Most test files share their worker's modules and globals with the files
 * run before them (`isolate: false`, see vitest.config.ts); files that draw a
 * page share one window too. Put back what a file may leave behind, so the
 * next one starts as if it ran alone: environment variables, the working
 * folder, fake timers, spies, and the page with its listeners and storage.
 */
const startEnv = { ...process.env };
const startCwd = process.cwd();

type Listener = Parameters<EventTarget['removeEventListener']>;
const PAGE_LISTENERS = Symbol.for('ariadne.pageListeners');
const pageState = globalThis as {
  [PAGE_LISTENERS]?: [EventTarget, Listener][];
};

/** The prototype that defines `addEventListener` for `target`. */
function listenerOwner(target: object): EventTarget | undefined {
  for (let at: unknown = target; at; at = Object.getPrototypeOf(at))
    if (Object.hasOwn(at, 'addEventListener')) return at as EventTarget;
  return undefined;
}

/**
 * Listeners added to the window, the document and its root elements. The
 * page's own classes (happy-dom's) may differ from Node's `EventTarget`, so
 * whatever prototype defines `addEventListener` for them is watched.
 */
function pageListeners(): [EventTarget, Listener][] {
  if (pageState[PAGE_LISTENERS]) return pageState[PAGE_LISTENERS];
  const added: [EventTarget, Listener][] = [];
  pageState[PAGE_LISTENERS] = added;
  const owners = new Set(
    [globalThis, window, document, document.documentElement]
      .map(listenerOwner)
      .filter((owner) => owner !== undefined),
  );
  for (const owner of owners) {
    const add = owner.addEventListener;
    owner.addEventListener = function (
      this: EventTarget,
      ...args: Parameters<EventTarget['addEventListener']>
    ) {
      const [type, listener, options] = args;
      const onPage =
        this === globalThis ||
        this === window ||
        this === document ||
        this === document.documentElement ||
        this === document.head ||
        this === document.body;
      if (onPage && listener)
        added.push([this, [type, listener, options as Listener[2]]]);
      add.apply(this, args);
    };
  }
  return added;
}

const page =
  typeof document === 'undefined'
    ? undefined
    : {
        listeners: pageListeners(),
        head: new Set(document.head.childNodes),
        root: document.documentElement
          .getAttributeNames()
          .map((name) => [name, document.documentElement.getAttribute(name)]),
      };

afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const name of Object.keys(process.env))
    if (!(name in startEnv)) Reflect.deleteProperty(process.env, name);
  Object.assign(process.env, startEnv);
  if (process.cwd() !== startCwd) process.chdir(startCwd);
  if (page) resetPage(page);
});

function resetPage({ listeners, head, root }: NonNullable<typeof page>): void {
  for (const [target, args] of listeners.splice(0))
    target.removeEventListener(...args);
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
  for (const element of [document.body, document.documentElement])
    for (const name of element.getAttributeNames())
      element.removeAttribute(name);
  for (const [name, value] of root)
    if (name && value !== null)
      document.documentElement.setAttribute(name, value);
  for (const node of [...document.head.childNodes])
    if (!head.has(node)) node.remove();
  document.title = '';
  // Sheets a view adopted (a table's column widths) go with its page.
  document.adoptedStyleSheets = [];
  localStorage.clear();
  sessionStorage.clear();
}
