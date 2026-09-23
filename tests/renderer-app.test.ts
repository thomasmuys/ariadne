// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/renderer/app.tsx';
import { ErrorBoundary } from '../src/renderer/boundaries.tsx';
import {
  itemHref,
  parseRoute,
  currentNavigation,
  rememberItemOrigin,
} from '../src/renderer/routes.ts';
import {
  createSampleReader,
  recoveryId,
  welcomeId,
} from '../src/renderer/sample-workspace.ts';
import type { ItemReader, ItemView } from '../src/renderer/sample-workspace.ts';

async function flush(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await flush(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mount(reader: ItemReader = createSampleReader()) {
  await flush(() => {
    root.render(
      createElement(StrictMode, null, createElement(App, { reader })),
    );
  });
}
async function navigate(hash: string) {
  await flush(() => {
    const oldURL = window.location.href;
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL }));
  });
}
function heading() {
  return container.querySelector('h1');
}
function sample(id: string, title = 'Sample'): ItemView {
  return { id, title, text: 'Read-only content' };
}

async function key(target: Element, value: string, shiftKey = false) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: value,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
    // Radix schedules roving focus and restoration after portal teardown.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function element(selector: string): HTMLElement {
  const match = document.querySelector<HTMLElement>(selector);
  if (!match) throw new Error(`Missing element: ${selector}`);
  return match;
}

it('opens the Help menu by keyboard, moves between items and restores focus on Escape', async () => {
  await mount();
  const trigger = element('.help-trigger');
  trigger.focus();
  await key(trigger, 'ArrowDown');
  expect(document.activeElement?.textContent).toBe('Keyboard guide');
  await key(element('[role="menuitem"]'), 'End');
  expect(document.activeElement?.textContent).toBe('About Ariadne');
  await key(element('[role="menuitem"]:focus'), 'Home');
  expect(document.activeElement?.textContent).toBe('Keyboard guide');
  await key(element('[role="menu"]'), 'Escape');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('hands menu focus to each named modal and returns it to Help without changing the route', async () => {
  await mount();
  const trigger = element('.help-trigger');
  for (const title of ['Keyboard guide', 'About Ariadne']) {
    await key(trigger, 'ArrowDown');
    if (title === 'About Ariadne')
      await key(element('[role="menuitem"]:focus'), 'End');
    await key(element('[role="menuitem"]:focus'), 'Enter');
    const dialog = element('[role="dialog"]');
    expect(
      document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')
        ?.textContent,
    ).toBe(title);
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby') ?? '')
        ?.textContent,
    ).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Close');
    expect(element('[role="region"][aria-label="Help details"]').tabIndex).toBe(
      0,
    );
    expect(container.getAttribute('aria-hidden')).toBe('true');
    await key(element('[role="dialog"] button'), 'Tab');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await key(element('[role="dialog"] button'), 'Tab', true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    if (title === 'Keyboard guide') await key(dialog, 'Escape');
    else {
      await act(async () => {
        element('[role="dialog"] button').click();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(container.getAttribute('aria-hidden')).toBeNull();
    expect(window.location.hash).toBe('');
  }
});

it('dismisses collapsed navigation back to its trigger', async () => {
  await mount();
  const trigger = element('.navigation-trigger');
  await flush(() => {
    trigger.click();
  });
  expect(element('[role="dialog"] nav a').textContent).toBe('Workspace');
  await key(element('[role="dialog"]'), 'Escape');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('lets destination focus win when collapsed navigation leaves an item', async () => {
  await mount({ readItem: (id) => Promise.resolve(sample(id)) });
  await navigate(itemHref(welcomeId));
  await flush(() => {
    element('.navigation-trigger').click();
  });
  element('.navigation-trigger').style.display = 'none';
  await act(async () => {
    const navigated = new Promise<void>((resolve) => {
      window.addEventListener(
        'hashchange',
        () => {
          resolve();
        },
        { once: true },
      );
    });
    element('[role="dialog"] nav a').click();
    await navigated;
  });
  expect(heading()?.textContent).toBe('Workspace');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement?.getAttribute('href')).toBe(
    itemHref(welcomeId),
  );
});

it('restores desktop navigation when a breakpoint hides the modal opener', async () => {
  await mount();
  const trigger = element('.navigation-trigger');
  await flush(() => {
    trigger.click();
  });
  // jsdom has no layout engine; the desktop harness exercises the real resize.
  trigger.style.display = 'none';
  await key(element('[role="dialog"]'), 'Escape');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(element('.sidebar nav a'));
  expect(window.location.hash).toBe('');
});

it('round-trips opaque IDs without deriving them from names or paths', () => {
  for (const id of ['fixed-123', 'a/b ?#%é', 'renamed document'])
    expect(parseRoute(itemHref(id))).toEqual({ kind: 'item', itemId: id });
  for (const hash of ['', '#', '#/'])
    expect(parseRoute(hash)).toEqual({ kind: 'workspace' });
  for (const hash of [
    '#/items/',
    '#/items/a/b',
    '#/other',
    '#/items/%ZZ',
    '#/items/%00',
  ])
    expect(parseRoute(hash)).toEqual({ kind: 'unavailable' });
});
it('mounts the workspace with normal links, main landmark and selected navigation', async () => {
  await mount();
  expect(heading()?.textContent).toBe('Workspace');
  expect(document.activeElement).toBe(heading());
  expect(
    container.querySelector('nav [aria-current="page"]')?.textContent,
  ).toBe('Workspace');
  const link = container.querySelector<HTMLAnchorElement>('a.skip-link');
  await flush(() => link?.click());
  expect(document.activeElement).toBe(container.querySelector('main'));
  expect(window.location.hash).toBe('');
});
it('opens a deep stable-ID link with loading, and focuses the loaded heading', async () => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', itemHref(welcomeId));
  await mount();
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    'Loading item…',
  );
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(heading()?.textContent).toBe('A place to begin');
  expect(document.activeElement).toBe(heading());
  expect(window.location.hash).toBe(itemHref(welcomeId));
});
it('recovers an actual sample read failure without changing the item URL', async () => {
  vi.useFakeTimers();
  await mount();
  await navigate(itemHref(recoveryId));
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(heading()?.textContent).toBe('This page could not be loaded');
  expect(document.activeElement).toBe(heading());
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await flush(() =>
    container
      .querySelector<HTMLButtonElement>(
        'section[aria-labelledby="recovery-heading"] button',
      )
      ?.click(),
  );
  expect(container.querySelector('[role="status"]')).not.toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(heading()?.textContent).toBe('Back on track');
  expect(window.location.hash).toBe(itemHref(recoveryId));
  expect(document.activeElement).toBe(heading());
});
it('focuses the loading status while a retried item read remains pending', async () => {
  let readCount = 0;
  let releaseRetry: ((item: ItemView) => void) | undefined;
  const reader: ItemReader = {
    readItem: () => {
      readCount += 1;
      return readCount === 1
        ? Promise.reject(new Error('Temporary read failure'))
        : new Promise<ItemView>((resolve) => {
            releaseRetry = resolve;
          });
    },
  };
  await mount(reader);
  await navigate(itemHref(welcomeId));
  expect(heading()?.textContent).toBe('This page could not be loaded');
  await flush(() =>
    container
      .querySelector<HTMLButtonElement>(
        'section[aria-labelledby="recovery-heading"] button',
      )
      ?.click(),
  );
  const loading = container.querySelector<HTMLElement>('[role="status"]');
  expect(loading?.textContent).toBe('Loading item…');
  expect(document.activeElement).toBe(loading);
  expect(readCount).toBe(2);
  await flush(() => releaseRetry?.(sample(welcomeId, 'Recovered after wait')));
  expect(heading()?.textContent).toBe('Recovered after wait');
  expect(document.activeElement).toBe(heading());
});
it('keeps the new item when a cancelled earlier read resolves late', async () => {
  let finishOld: ((item: ItemView) => void) | undefined;
  const reader: ItemReader = {
    readItem: vi.fn((id: string) =>
      id === 'old'
        ? new Promise<ItemView>((resolve) => {
            finishOld = resolve;
          })
        : Promise.resolve(sample(id, 'New item')),
    ),
  };
  await mount(reader);
  await navigate(itemHref('old'));
  await navigate(itemHref('new'));
  expect(heading()?.textContent).toBe('New item');
  await flush(() => finishOld?.(sample('old', 'Stale item')));
  expect(heading()?.textContent).toBe('New item');
});
it('contains synchronous and asynchronous adapter failures and handles missing items', async () => {
  const reader: ItemReader = {
    readItem: vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('Private diagnostic');
      })
      .mockRejectedValueOnce(new Error('Private diagnostic'))
      .mockResolvedValue(null),
  };
  await mount(reader);
  await navigate(itemHref('missing'));
  expect(heading()?.textContent).toBe('This page could not be loaded');
  expect(container.textContent).not.toContain('Private diagnostic');
  await flush(() =>
    container
      .querySelector<HTMLButtonElement>(
        'section[aria-labelledby="recovery-heading"] button',
      )
      ?.click(),
  );
  expect(heading()?.textContent).toBe('This page could not be loaded');
  await flush(() =>
    container
      .querySelector<HTMLButtonElement>(
        'section[aria-labelledby="recovery-heading"] button',
      )
      ?.click(),
  );
  expect(heading()?.textContent).toBe('Item unavailable');
  await navigate('#/items/%ZZ');
  expect(heading()?.textContent).toBe('Item unavailable');
  await navigate('#/');
  expect(heading()?.textContent).toBe('Workspace');
});
it('contains a render exception and remounts its subtree on Retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  function Example() {
    if (broken) throw new Error('Render failure');
    return createElement('p', null, 'Recovered render');
  }
  await flush(() => {
    root.render(createElement(ErrorBoundary, null, createElement(Example)));
  });
  expect(heading()?.textContent).toBe('This page could not be loaded');
  broken = false;
  await flush(() =>
    container
      .querySelector<HTMLButtonElement>(
        'section[aria-labelledby="recovery-heading"] button',
      )
      ?.click(),
  );
  expect(container.textContent).toBe('Recovered render');
});
it('cancels sample reads without consuming the recoverable failure', async () => {
  vi.useFakeTimers();
  const reader = createSampleReader();
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(reader.readItem(recoveryId, cancelled.signal)).rejects.toThrow(
    'Read cancelled',
  );
  const active = reader.readItem(recoveryId, new AbortController().signal);
  const failure = expect(active).rejects.toThrow('Sample read failure');
  await vi.advanceTimersByTimeAsync(300);
  await failure;
});
it('restores the invoking item link when returning to Workspace', async () => {
  await mount({ readItem: (id) => Promise.resolve(sample(id)) });
  const link = container.querySelector<HTMLAnchorElement>(
    'a[href="#/items/sample-01"]',
  );
  if (!link) throw new Error('Missing sample link');
  await flush(() => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await navigate(itemHref(welcomeId));
  await navigate('#/');
  expect(document.activeElement).toBe(
    container.querySelector('a[href="#/items/sample-01"]'),
  );
});

it('keeps invoking focus on each history entry across multiple item visits', async () => {
  await mount({ readItem: (id) => Promise.resolve(sample(id)) });
  const firstHref = itemHref(welcomeId);
  const secondHref = itemHref(recoveryId);
  window.history.replaceState({ foreign: 'preserved' }, '', '/');
  rememberItemOrigin(firstHref);
  const firstEntry: unknown = window.history.state;
  expect(firstEntry).toMatchObject({ foreign: 'preserved' });
  await navigate(firstHref);
  window.history.replaceState(null, '', '#/');
  rememberItemOrigin(secondHref);
  const secondEntry: unknown = window.history.state;
  await navigate(secondHref);
  await flush(() => {
    window.history.replaceState(secondEntry, '', '#/');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(document.activeElement?.getAttribute('href')).toBe(secondHref);
  await navigate(firstHref);
  await flush(() => {
    window.history.replaceState(firstEntry, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(document.activeElement?.getAttribute('href')).toBe(firstHref);
  expect(currentNavigation().returnHref).toBe(firstHref);
});
it('initializes a new Workspace return entry and rejects malformed focus metadata', async () => {
  await mount();
  await navigate(itemHref(welcomeId));
  await flush(() => {
    window.history.replaceState(null, '', '#/');
    window.dispatchEvent(
      new HashChangeEvent('hashchange', {
        oldURL: `http://localhost/${itemHref(welcomeId)}`,
      }),
    );
  });
  expect(document.activeElement?.getAttribute('href')).toBe(
    itemHref(welcomeId),
  );
  window.history.replaceState(
    { 'ariadne.renderer.returnHref.v1': 123 },
    '',
    '#/',
  );
  expect(currentNavigation().returnHref).toBeNull();
});
