import type { Page } from '@ariadne/contracts';
import type { Shell } from './shell.ts';

/** A yes-or-no mark on a page that a header button turns on and off. */
export type PageFlag = 'isTemplate' | 'isDatabase';

export interface PageFlagToggle {
  /** Shows whether the open page has the flag. */
  render(): void;
  /**
   * Sets the flag on page `id`. Resolves to the page as the host stored it,
   * or undefined when another change of this flag is still on its way.
   */
  set(id: string, on: boolean): Promise<Page | undefined>;
  setConnected(connected: boolean): void;
}

export interface PageFlagOptions {
  shell: Shell;
  button: HTMLButtonElement;
  flag: PageFlag;
  /** Stores the flag; resolves to the page as the host has it now. */
  store(id: string, on: boolean): Promise<Page>;
  /** Runs after the host stored a change the button made. */
  changed?(page: Page): void;
}

/**
 * A header button that marks the open page (Template, Database), pressed
 * while the page has the mark. One change at a time, so a double click
 * can't send the same flip twice; the answer changes only the flag, keeping
 * a title typed meanwhile.
 */
export function createPageFlag({
  shell,
  button,
  flag,
  store,
  changed,
}: PageFlagOptions): PageFlagToggle {
  let busy = false;

  const openPage = (): Page | undefined =>
    shell.current && shell.pages.find((p) => p.id === shell.current?.id);

  function render(): void {
    button.setAttribute('aria-pressed', String(openPage()?.[flag] === true));
  }

  async function set(id: string, on: boolean): Promise<Page | undefined> {
    if (busy) return undefined;
    busy = true;
    button.disabled = true;
    let updated: Page;
    try {
      updated = await store(id, on);
    } finally {
      busy = false;
      button.disabled = !shell.connected;
    }
    shell.pages = shell.pages.map((p) =>
      p.id === updated.id ? { ...p, [flag]: updated[flag] } : p,
    );
    shell.renderTree();
    return updated;
  }

  button.addEventListener('click', () => {
    const page = openPage();
    if (!page) return;
    shell.run(
      set(page.id, !page[flag]).then((updated) => {
        if (updated) changed?.(updated);
      }),
    );
  });

  return {
    render,
    set,
    setConnected(connected) {
      button.disabled = !connected || busy;
    },
  };
}
