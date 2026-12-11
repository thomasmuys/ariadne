import type { Page } from '@ariadne/contracts';
import { $, type Shell } from '../shell.ts';
import { createIconPicker } from './picker/icon-picker.ts';
import { latestAnswerPer } from '../latest-answer.ts';

export interface PageIconControl {
  /** Shows the open page's icon, or Add icon when it has none. */
  render(): void;
  /**
   * Puts icons still on their way to the host over a list fetched from it,
   * so an older list never shows the icon a page had before.
   */
  withPending(pages: Page[]): Page[];
  setConnected(connected: boolean): void;
}

/** An icon change the host has not answered yet. */
interface Pending {
  icon: string;
  /** What the host held before the first change still on its way. */
  stored: string;
}

/**
 * The open page's icon in its header: the icon above the title, or an Add
 * icon action, both opening a picker. The tree and link chips follow at
 * once; the host's answer then replaces the guess.
 */
export function createPageIconControl(
  shell: Shell,
  /** Tells favourites and recent, which show icons too. */
  changed: () => void,
): PageIconControl {
  const { api, run } = shell;
  const iconButton = $<HTMLButtonElement>('#page-icon');
  const addButton = $<HTMLButtonElement>('#add-page-icon');
  /** The page the picker was opened for; a choice goes to it. */
  let pickingFor: string | undefined;
  const picker = createIconPicker({
    parent: $('#page'),
    pick: (icon) => {
      if (pickingFor) run(save(pickingFor, icon));
    },
  });
  const pending = new Map<string, Pending>();
  /** Only the latest change's answer to each page is applied. */
  const saves = latestAnswerPer<string>();

  const openPage = (): Page | undefined =>
    shell.current && shell.pagesById.get(shell.current.id);

  function render(): void {
    const page = openPage();
    // The picker is for one page: another page opening closes it.
    if (picker.isOpen && page?.id !== pickingFor) picker.close(false);
    const icon = page?.icon ?? '';
    const hide = icon === '' ? iconButton : addButton;
    const show = icon === '' ? addButton : iconButton;
    iconButton.textContent = icon;
    show.hidden = false;
    // The button just used can be the one that goes: keep the keyboard here.
    const hadFocus = document.activeElement === hide;
    hide.hidden = true;
    if (hadFocus) show.focus();
  }

  /** Sets the icon on the page and in the tree, keeping a typed title. */
  function show(id: string, icon: string): void {
    shell.pages = shell.pages.map((p) => (p.id === id ? { ...p, icon } : p));
    shell.renderTree();
    render();
  }

  async function save(id: string, icon: string): Promise<void> {
    const page = shell.pagesById.get(id);
    if (!page || page.icon === icon) return;
    const asked = saves.ask(id);
    const stored = pending.get(id)?.stored ?? page.icon;
    pending.set(id, { icon, stored });
    show(id, icon);
    try {
      const updated = await api.call('pages.setIcon', { id, icon });
      // A list fetched before this change must be fetched again.
      shell.renames.drop();
      const latest = pending.get(id);
      if (latest && !asked.stale()) {
        pending.delete(id);
        show(id, updated.icon);
      } else if (latest) {
        latest.stored = updated.icon;
      }
      changed();
    } catch (error) {
      const latest = pending.get(id);
      if (latest && !asked.stale()) {
        pending.delete(id);
        show(id, latest.stored);
      }
      throw error;
    }
  }

  for (const opener of [iconButton, addButton]) {
    opener.setAttribute('aria-haspopup', 'dialog');
    opener.setAttribute('aria-expanded', 'false');
    opener.addEventListener('click', () => {
      if (picker.isOpen) return picker.close(true);
      const page = openPage();
      if (!page) return;
      pickingFor = page.id;
      picker.open(opener, page.icon);
    });
  }

  return {
    render,
    withPending: (pages) =>
      pages.map((page) => {
        const waiting = pending.get(page.id);
        return waiting ? { ...page, icon: waiting.icon } : page;
      }),
    setConnected(connected) {
      iconButton.disabled = !connected;
      addButton.disabled = !connected;
      if (!connected) picker.close(false);
    },
  };
}
