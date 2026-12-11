import type { ConversationMessage, Page } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { drawTargets, nextTarget, targetKey } from '../../browser/clip-dom.ts';
import {
  clipTargets,
  pageName,
  type ClipTarget,
} from '../../browser/clip-targets.ts';
import { button, el } from '../../dom.ts';
import type { ShowNotice } from '../../notice.ts';
import { placeMenu } from '../../picker/place.ts';

/** What saving answers to pages needs from the window. */
export interface SaveToPageOptions {
  /** Every page, as the sidebar shows them. */
  pages(): readonly Page[];
  /** The page open behind the assistant, offered first after the last one saved to. */
  currentPage(): string | undefined;
  /** The project a new page joins, if one is chosen. */
  project(): string | undefined;
  /** Says it was saved, with Undo. */
  showNotice: ShowNotice;
}

export interface SaveToPage {
  /** Save to page under `answer`. */
  button(answer: ConversationMessage): HTMLButtonElement;
  /** Whether the page chooser is open: the transcript holds redraws meanwhile. */
  readonly isOpen: boolean;
  close(): void;
}

/** Numbers the choosers, for their list's id. */
let made = 0;

/**
 * Save to page under an answer: a popover that finds a page by its title,
 * or names a new one, and adds the answer to its end under a link back to
 * the conversation. A notice says where it went, with Undo. `closed` runs
 * once the popover closes, for a redraw it held back.
 */
export function createSaveToPage(
  api: Pick<AriadneBridge, 'call'>,
  options: SaveToPageOptions & {
    onError(error: unknown): void;
    closed(): void;
  },
): SaveToPage {
  const { popover, find, list } = chooserDom();

  let answer: ConversationMessage | undefined;
  let opener: string | undefined;
  /** The transcript the opener sits in: the view and the panel can both draw an answer. */
  let scope: ParentNode = document;
  let targets: ClipTarget[] = [];
  let chosen: string | undefined;
  /** The page the last answer went to: offered first next time. */
  let lastPage: string | undefined;

  function draw(): void {
    targets = clipTargets(options.pages(), find.value, [
      lastPage,
      options.currentPage(),
    ]);
    if (!targets.some((target) => targetKey(target) === chosen))
      chosen = targets[0] && targetKey(targets[0]);
    drawTargets({ find, list }, targets, chosen, (key) => {
      chosen = key;
      void save();
    });
  }

  function open(target: ConversationMessage, from: HTMLButtonElement): void {
    answer = target;
    opener = from.dataset['focusKey'];
    scope = from.closest('.chat-transcript') ?? document;
    find.value = '';
    chosen = undefined;
    if (!popover.isConnected) document.body.append(popover);
    popover.hidden = false;
    from.setAttribute('aria-expanded', 'true');
    draw();
    placeBeside(popover, from);
    find.focus();
  }

  /** The button that opened it, as the transcript drew it last. */
  const openerButton = () =>
    opener
      ? scope.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(opener)}"]`,
        )
      : null;

  function close(returnFocus: boolean): void {
    if (popover.hidden) return;
    popover.hidden = true;
    const from = openerButton();
    from?.setAttribute('aria-expanded', 'false');
    if (returnFocus) from?.focus();
    options.closed();
  }

  async function save(): Promise<void> {
    const target = targets.find((each) => targetKey(each) === chosen);
    const saving = answer;
    if (!target || !saving) return;
    close(true);
    const pageId = await saveAnswer(api, options, target, saving);
    if (pageId) lastPage = pageId;
  }

  find.addEventListener('input', draw);
  find.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      chosen = nextTarget(targets, chosen, event.key === 'ArrowDown' ? 1 : -1);
      draw();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      draw();
      void save();
    }
  });
  popover.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  // Clicking elsewhere closes it; switching to another app does not.
  popover.addEventListener('focusout', (event) => {
    if (popover.contains(event.relatedTarget as Node | null)) return;
    setTimeout(() => {
      if (document.hasFocus() && !popover.contains(document.activeElement))
        close(false);
    });
  });

  return {
    button(target) {
      const save = button(
        'Save to page',
        (event) => {
          if (!popover.hidden && answer?.id === target.id) close(true);
          else open(target, event.currentTarget as HTMLButtonElement);
        },
        {
          className: 'quiet small',
          title: 'Add this answer to a page',
        },
      );
      save.dataset['focusKey'] = `save-${String(target.id)}`;
      save.setAttribute('aria-haspopup', 'dialog');
      save.setAttribute('aria-expanded', 'false');
      return save;
    },
    get isOpen() {
      return !popover.hidden;
    },
    close: () => close(false),
  };
}

/** The popover: a field that finds a page or names a new one, and the pages it lists. */
function chooserDom() {
  const id = `save-to-page-${(made += 1)}`;
  const find = el('input', {
    id: `${id}-find`,
    type: 'search',
    className: 'field small',
    placeholder: 'Find a page, or name a new one',
    autocomplete: 'off',
    spellcheck: false,
  });
  const list = el('ul', { id: `${id}-pages`, className: 'clip-pages' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Pages');
  find.setAttribute('role', 'combobox');
  find.setAttribute('aria-autocomplete', 'list');
  find.setAttribute('aria-expanded', 'true');
  find.setAttribute('aria-controls', list.id);
  find.setAttribute('aria-label', 'Page to save the answer to');
  const popover = el(
    'div',
    { className: 'menu chat-save-page' },
    el('label', {
      className: 'chat-save-label',
      htmlFor: find.id,
      textContent: 'Save to',
    }),
    find,
    list,
  );
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Save the answer to a page');
  popover.hidden = true;
  return { popover, find, list };
}

/**
 * Saves `answer` to the target page, making it first when it is new, and
 * says so with Undo: Undo takes the answer out again, or moves a page made
 * for it to the trash. Answers with the page's id, or undefined when it
 * failed (said through `onError`).
 */
async function saveAnswer(
  api: Pick<AriadneBridge, 'call'>,
  options: Pick<SaveToPageOptions, 'project' | 'showNotice'> & {
    onError(error: unknown): void;
  },
  target: ClipTarget,
  answer: ConversationMessage,
): Promise<string | undefined> {
  let created: Page | undefined;
  try {
    const pageId =
      target.kind === 'page'
        ? target.id
        : (created = await api.call('pages.create', {
            title: target.title,
            projectId: options.project() ?? null,
          })).id;
    const { undo } = await api.call('conversations.saveToPage', {
      answerId: answer.id,
      pageId,
    });
    options.showNotice(`Saved the answer to “${pageName(target.title)}”.`, {
      label: 'Undo',
      name: 'Undo saving the answer',
      run: () =>
        void (
          created
            ? api.call('pages.delete', { id: created.id })
            : api.call('pages.update', { id: pageId, update: undo })
        ).catch(options.onError),
    });
    return pageId;
  } catch (error) {
    // A page made for an answer that could not be saved goes again.
    if (created)
      void api.call('pages.delete', { id: created.id }).catch(() => {});
    options.onError(error);
    return undefined;
  }
}

/** Puts the popover under (or over) the button that opened it, inside the window. */
function placeBeside(popover: HTMLElement, from: HTMLElement): void {
  const box = from.getBoundingClientRect();
  const width = Math.min(320, window.innerWidth - 16);
  popover.style.width = `${width}px`;
  const at = placeMenu(
    box,
    { width, height: popover.offsetHeight || 240 },
    { width: window.innerWidth, height: window.innerHeight },
  );
  Object.assign(popover.style, {
    left: `${at.left}px`,
    top: `${at.top}px`,
    maxHeight: `${at.maxHeight}px`,
  });
}
