import type { Page } from '@ariadne/contracts';
import { $, type Shell } from '../shell.ts';
import { createIconPicker } from './picker/icon-picker.ts';

export interface PageIconControl {
  /** Shows the open page's icon, or Add icon when it has none. */
  render(): void;
  setConnected(connected: boolean): void;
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
  const picker = createIconPicker({
    parent: $('#page'),
    pick: (icon) => run(save(icon)),
  });
  /** Bumped on each change, so only the latest answer is applied. */
  let saves = 0;

  const openPage = (): Page | undefined =>
    shell.current && shell.pagesById.get(shell.current.id);

  function render(): void {
    const icon = openPage()?.icon ?? '';
    iconButton.hidden = icon === '';
    iconButton.textContent = icon;
    addButton.hidden = icon !== '';
  }

  /** Sets the icon on the page and in the tree, keeping a typed title. */
  function show(id: string, icon: string): void {
    shell.pages = shell.pages.map((p) => (p.id === id ? { ...p, icon } : p));
    shell.renderTree();
    render();
  }

  async function save(icon: string): Promise<void> {
    const page = openPage();
    if (!page || page.icon === icon) return;
    const sequence = ++saves;
    show(page.id, icon);
    try {
      const updated = await api.call('pages.setIcon', { id: page.id, icon });
      // A list fetched before this change must be fetched again.
      shell.renameCount += 1;
      if (sequence === saves) show(updated.id, updated.icon);
      changed();
    } catch (error) {
      if (sequence === saves) show(page.id, page.icon);
      throw error;
    }
  }

  for (const opener of [iconButton, addButton]) {
    opener.setAttribute('aria-haspopup', 'dialog');
    opener.setAttribute('aria-expanded', 'false');
    opener.addEventListener('click', () => {
      if (picker.isOpen) picker.close(true);
      else picker.open(opener, openPage()?.icon ?? '');
    });
  }

  return {
    render,
    setConnected(connected) {
      iconButton.disabled = !connected;
      addButton.disabled = !connected;
      if (!connected) picker.close(false);
    },
  };
}
