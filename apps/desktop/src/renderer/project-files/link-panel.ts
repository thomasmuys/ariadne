import type { Page } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { buildTree, type TreeNode } from '../page-tree/tree.ts';
import { latestAnswer } from '../latest-answer.ts';

export interface LinkPanelOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** The project whose file is linked. */
  projectId(): string;
  /** The project's pages, to choose from. */
  pages(): readonly Page[];
  openPage(id: string): void;
  onError(error: unknown): void;
}

export interface LinkPanel {
  /**
   * Opens the panel for a file, after its `row`; closes any other. The chip
   * points at `line` when given.
   */
  open(path: string, name: string, row: HTMLElement, line?: number): void;
  close(returnFocus: boolean): void;
}

/** A page to choose and how deep it sits in the tree. */
export interface PageChoice {
  page: Page;
  depth: number;
}

/**
 * The pages to link into, in tree order with their depth; while a filter
 * is typed, only the pages whose title has it in them, flat.
 */
export function pageChoices(
  pages: readonly Page[],
  filter: string,
): PageChoice[] {
  const wanted = filter.trim().toLowerCase();
  const out: PageChoice[] = [];
  const walk = (nodes: readonly TreeNode[], depth: number) => {
    for (const node of nodes) {
      const title = (node.page.title || 'Untitled').toLowerCase();
      if (!wanted || title.includes(wanted))
        out.push({ page: node.page, depth: wanted ? 0 : depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildTree(pages), 0);
  return out;
}

/**
 * The small panel under a file's row that links the file into one of the
 * project's pages: a field to find a page, the pages, and Cancel. Choosing
 * a page adds a chip for the file at its end and opens it.
 */
export function createLinkPanel(options: LinkPanelOptions): LinkPanel {
  let current: { panel: HTMLElement; row: HTMLElement } | undefined;
  /** Only the newest link may close the panel or open its page. */
  const links = latestAnswer();

  function close(returnFocus: boolean): void {
    if (!current) return;
    const { panel, row } = current;
    current = undefined;
    links.drop();
    const hadFocus = panel.contains(document.activeElement);
    panel.remove();
    if (returnFocus || hadFocus)
      row.querySelector<HTMLElement>('[data-focus-key^="link:"]')?.focus();
  }

  async function link(
    path: string,
    line: number | undefined,
    pageId: string,
  ): Promise<void> {
    const mine = links.ask();
    try {
      await options.api.call('projectFiles.linkInPage', {
        projectId: options.projectId(),
        path,
        pageId,
        ...(line === undefined ? {} : { line }),
      });
    } catch (error) {
      if (!mine.stale()) options.onError(error);
      return;
    }
    if (mine.stale()) return;
    close(false);
    options.openPage(pageId);
  }

  function list(
    path: string,
    line: number | undefined,
    filter: string,
  ): HTMLElement {
    const choices = pageChoices(options.pages(), filter);
    if (choices.length === 0) {
      return el('p', {
        className: 'hint',
        textContent: filter.trim()
          ? 'No page title has that in it.'
          : 'This project has no pages yet.',
      });
    }
    const ul = el('ul', { className: 'file-link-pages' });
    ul.setAttribute('aria-label', 'Pages');
    for (const { page, depth } of choices) {
      const choose = button(
        page.title || 'Untitled',
        () => void link(path, line, page.id),
        { className: 'file-item' },
      );
      choose.style.paddingLeft = `calc(var(--space-2) + ${depth} * var(--space-4))`;
      ul.append(el('li', {}, choose));
    }
    return ul;
  }

  function open(
    path: string,
    name: string,
    row: HTMLElement,
    line?: number,
  ): void {
    close(false);
    const find = el('input', {
      type: 'search',
      className: 'field small',
      placeholder: 'Find a page',
    });
    find.setAttribute('aria-label', 'Find a page');
    let pages = list(path, line, '');
    find.addEventListener('input', () => {
      const next = list(path, line, find.value);
      pages.replaceWith(next);
      pages = next;
    });
    const cancel = button('Cancel', () => close(true), {
      className: 'quiet small',
    });
    const panel = el(
      'div',
      { className: 'file-link-panel' },
      el('p', {
        className: 'file-link-title',
        textContent: `Link ${name} in…`,
      }),
      find,
      pages,
      cancel,
    );
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', `Link ${name} in a page`);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (event.key === 'Enter' && event.target === find) {
        event.preventDefault();
        pages.querySelector<HTMLButtonElement>('button')?.click();
      }
    });
    row.after(panel);
    current = { panel, row };
    find.focus();
    // Its pages may start below the fold, as under the shared files list.
    panel.scrollIntoView({ block: 'nearest' });
  }

  return { open, close };
}
