import {
  headingElement,
  outlineHeadings,
  placeCursorAtHeading,
  type Editor,
  type OutlineHeading,
} from '@ariadne/editor';
import { createOutlineList } from './outline-list.ts';

/** Where the window remembers that the outline shows beside pages. */
export const OUTLINE_KEY = 'ariadne:page-outline';

/**
 * Room the outline takes beside the page: its width plus a margin to the
 * window's edge. page-outline.css sets it as `--outline-room`; this is the
 * same number, for when styles are missing (tests).
 */
export const OUTLINE_ROOM = 192;

/** The narrowest the page may get to make room for the outline beside it. */
export const MIN_PAGE_WIDTH = 520;

/** How far below the top of the view a heading starts its section. */
const SECTION_LINE = 120;

export interface PageOutlineOptions {
  /** The Outline button in the page's header. */
  button: HTMLButtonElement;
  /** The list's container, inside the page view (`position: relative`). */
  root: HTMLElement;
  /** The page view, which makes room for the outline beside it. */
  page: HTMLElement;
  /** What scrolls the page; its width says whether there is room. */
  scroller: HTMLElement;
  /** Remembers the choice across restarts. Defaults to `localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export interface PageOutline {
  /** Lists `editor`'s headings (the open page's) until it is destroyed. */
  watch(editor: Editor): void;
  /** Works out again whether the outline fits beside the page. */
  measure(): void;
}

/**
 * The index of the heading whose section is on screen: the last one at or
 * above `line`, or the first while the view is above it. -1 for none.
 */
export function currentSection(tops: readonly number[], line: number): number {
  let current = tops.length > 0 ? 0 : -1;
  for (const [index, top] of tops.entries()) {
    if (top > line) break;
    current = index;
  }
  return current;
}

/**
 * The heading whose section is at the top of `scroller`. At the bottom, a
 * heading near the end can't reach the top, so the one just `picked` stays
 * current while it is on screen.
 */
function sectionOnScreen(
  editor: Editor,
  headings: readonly OutlineHeading[],
  scroller: HTMLElement,
  picked: number | undefined,
): number {
  const view = scroller.getBoundingClientRect();
  const tops = headings.map(
    ({ pos }) =>
      (headingElement(editor, pos)?.getBoundingClientRect().top ?? Infinity) -
      view.top,
  );
  const top = picked === undefined ? undefined : tops[picked];
  const atBottom =
    scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  if (atBottom && top !== undefined && top >= 0 && top < view.height) {
    return picked!;
  }
  return currentSection(tops, SECTION_LINE);
}

/**
 * Whether a side panel (assistant, comments) lies over the page: below
 * 900 px they overlay the view (base.css).
 */
function panelOverPage(): boolean {
  const { classList } = document.body;
  return (
    window.matchMedia('(width < 900px)').matches &&
    (classList.contains('ai-open') || classList.contains('comments-open'))
  );
}

/** Scrolls smoothly unless the user asked for less motion. */
function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

/** Runs `work` once in the next frame, however often it is asked for. */
function perFrame(work: () => void): () => void {
  let frame = 0;
  return () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      work();
    });
  };
}

/**
 * The page's outline: its headings in a slim list beside the page, opened
 * from the header's Outline button. Clicking one goes to it, and the heading
 * of the section on screen is marked. Where the window is too narrow, the
 * list opens over the page from the button instead and closes after a pick.
 */
export function createPageOutline({
  button,
  root,
  page,
  scroller,
  storage = localStorage,
}: PageOutlineOptions): PageOutline {
  const list = createOutlineList((index) => go(index));
  root.append(...list.elements);
  root.setAttribute('aria-label', 'Outline');
  button.setAttribute('aria-controls', root.id);

  let editor: Editor | undefined;
  let headings: OutlineHeading[] = [];
  /** Shown beside the page when there is room: the remembered choice. */
  let pinned = storage.getItem(OUTLINE_KEY) === 'open';
  /** Opened over the page in a narrow window, until a pick or Escape. */
  let peeking = false;
  let wide = true;
  /** The heading last picked, kept as current while it is on screen. */
  let picked: number | undefined;

  const shown = () => (wide ? pinned : peeking);

  function markCurrent(): void {
    if (root.hidden || !editor) return;
    list.mark(sectionOnScreen(editor, headings, scroller, picked));
  }

  function apply(): void {
    const visible = shown() && editor !== undefined;
    // Focus in a list about to hide goes to the button, not the body.
    if (!visible && root.contains(document.activeElement)) button.focus();
    const wasHidden = root.hidden;
    root.hidden = !visible;
    if (visible && wasHidden) render();
    root.dataset.mode = wide ? 'beside' : 'over';
    // Over the page, it is a popover with the shared menu box.
    root.classList.toggle('menu', visible && !wide);
    // Beside the page, the page moves over (page-outline.css).
    if (visible && wide) page.dataset.outline = 'beside';
    else delete page.dataset.outline;
    button.setAttribute('aria-expanded', String(shown()));
    // Over the page, it opens under the button in the page's header.
    if (visible && !wide) {
      root.style.top = `${button.offsetTop + button.offsetHeight + 4}px`;
    } else {
      root.style.removeProperty('top');
    }
    markCurrent();
  }

  /** Lists the headings again; a hidden outline waits until it shows. */
  function render(): void {
    if (root.hidden) return;
    headings = editor ? outlineHeadings(editor.state.doc) : [];
    list.render(headings);
    markCurrent();
  }

  /** After an edit, an index picked before may name another heading. */
  function edited(): void {
    picked = undefined;
    render();
  }

  function closePeek(focusButton: boolean): void {
    if (!peeking) return;
    peeking = false;
    apply();
    if (focusButton) button.focus();
  }

  function go(index: number): void {
    const heading = headings[index];
    if (!editor || !heading || !placeCursorAtHeading(editor, heading.pos))
      return;
    picked = index;
    closePeek(false);
    headingElement(editor, heading.pos)?.scrollIntoView({
      block: 'start',
      behavior: scrollBehavior(),
    });
    markCurrent();
  }

  function measure(): void {
    const room =
      parseFloat(getComputedStyle(page).getPropertyValue('--outline-room')) ||
      OUTLINE_ROOM;
    const next =
      scroller.clientWidth - room >= MIN_PAGE_WIDTH && !panelOverPage();
    if (next === wide) return;
    wide = next;
    peeking = false;
    apply();
  }

  function toggle(): void {
    if (wide) {
      pinned = !pinned;
      if (pinned) storage.setItem(OUTLINE_KEY, 'open');
      else storage.removeItem(OUTLINE_KEY);
      apply();
      return;
    }
    peeking = !peeking;
    apply();
    if (peeking) list.focusCurrent();
  }

  button.addEventListener('click', toggle);
  followPeek({ root, button, peeking: () => peeking, close: closePeek });
  followScroll({
    scroller,
    mark: () => {
      if (!root.hidden) markCurrent();
    },
    dropPick: () => (picked = undefined),
  });
  followRoom(scroller, measure);
  const renderSoon = perFrame(edited);

  return {
    watch(next) {
      editor = next;
      picked = undefined;
      apply();
      render();
      next.on('update', renderSoon);
      next.on('destroy', () => {
        if (editor !== next) return;
        editor = undefined;
        peeking = false;
        apply();
        render();
      });
    },
    measure,
  };
}

/**
 * Closes the outline opened over the page on Escape (back to the button),
 * a press outside it, or the focus leaving it, but not the window losing
 * focus (docs/lessons.md).
 */
function followPeek({
  root,
  button,
  peeking,
  close,
}: {
  root: HTMLElement;
  button: HTMLButtonElement;
  peeking: () => boolean;
  close: (focusButton: boolean) => void;
}): void {
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !peeking()) return;
    event.preventDefault();
    close(true);
  });
  root.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null;
    if (!peeking() || !document.hasFocus()) return;
    if (next && (root.contains(next) || next === button)) return;
    close(false);
  });
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Node;
    if (peeking() && !root.contains(target) && !button.contains(target)) {
      close(false);
    }
  });
}

/**
 * Marks the current section as `scroller` scrolls, once a frame. A wheel,
 * key or press is the user scrolling on, so a picked heading no longer holds.
 */
function followScroll({
  scroller,
  mark,
  dropPick,
}: {
  scroller: HTMLElement;
  mark: () => void;
  dropPick: () => void;
}): void {
  scroller.addEventListener('scroll', perFrame(mark), { passive: true });
  for (const type of ['wheel', 'keydown', 'pointerdown'] as const) {
    scroller.addEventListener(type, dropPick, { passive: true });
  }
}

/**
 * Calls `measure` when `scroller` changes size, and when a side panel opens
 * or closes, since one over the page leaves no room beside it.
 */
function followRoom(scroller: HTMLElement, measure: () => void): void {
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(measure).observe(scroller);
  }
  new MutationObserver(measure).observe(document.body, {
    attributeFilter: ['class'],
  });
}
