import { MAX_REMEMBER_CHARS } from '@ariadne/contracts';
import { el } from '../dom.ts';

/*
 * **Remember in project** on text selected in a chat's answer or a run's
 * reply. Each such text is marked `data-remember`, inside an element whose
 * `data-project-id` names the project it belongs to.
 */

/** Text selected where it can be remembered, and its project. */
export interface Rememberable {
  text: string;
  projectId: string;
  /** Where the selection ends on screen, to put the button under. */
  rect: Pick<DOMRect, 'left' | 'bottom' | 'right'>;
}

const elementOf = (node: Node): Element | null =>
  node instanceof Element ? node : node.parentElement;

/** The project of a chat or run on screen that `element` lies in. */
function projectOf(element: Element): string | undefined {
  const owner = element.closest<HTMLElement>('[data-project-id]');
  // A view left by a shortcut keeps its selection, out of sight.
  if (!owner?.isConnected || owner.closest('[hidden]')) return undefined;
  return owner.dataset['projectId'];
}

/**
 * The selected text, when it lies inside text marked `data-remember` of one
 * project's chat or run (`live` says which projects are in use), cut to
 * what one remember saves.
 */
export function rememberable(
  selection: Selection | null,
  live: (projectId: string) => boolean,
): Rememberable | undefined {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return undefined;
  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer)?.closest('[data-remember]');
  const end = elementOf(range.endContainer)?.closest('[data-remember]');
  // One answer or reply: across two, the text would take the controls between.
  if (!start || start !== end) return undefined;
  const projectId = projectOf(start);
  if (!projectId || !live(projectId)) return undefined;
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const rects = range.getClientRects();
  const last = rects.length > 0 ? rects[rects.length - 1] : undefined;
  return {
    text: [...text].slice(0, MAX_REMEMBER_CHARS).join(''),
    projectId,
    rect: last ?? range.getBoundingClientRect(),
  };
}

/**
 * The button that shows under selected text that can be remembered, and
 * the selection it would save. The selection is kept while the keyboard is
 * in the Ctrl+K palette, which takes it away, so the palette's **Remember
 * selection in project** finds it.
 */
export function createRememberButton({
  live,
  remember,
  keepWhile,
}: {
  live: (projectId: string) => boolean;
  remember: (chosen: Rememberable) => void;
  /** Whether the selection is still wanted though it is gone (the palette is open). */
  keepWhile: () => boolean;
}): { pending(): Rememberable | undefined; take(): Rememberable | undefined } {
  let pending: Rememberable | undefined;
  let frame: number | undefined;
  const element = el('button', {
    type: 'button',
    className: 'remember-selection small',
    textContent: 'Remember in project',
    title: 'Add the selected text to the project’s Memory page',
  });
  element.hidden = true;
  // Pressing keeps the selection and the keyboard where they are.
  element.addEventListener('mousedown', (event) => event.preventDefault());
  element.addEventListener('click', () => {
    const chosen = take();
    if (chosen) remember(chosen);
  });
  document.body.append(element);

  function place(found: Rememberable): void {
    const width = element.offsetWidth || 160;
    const left = Math.max(
      8,
      Math.min(found.rect.right - width, window.innerWidth - width - 8),
    );
    const top = Math.min(found.rect.bottom + 6, window.innerHeight - 40);
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  }

  function look(): void {
    frame = undefined;
    const found = rememberable(document.getSelection(), live);
    if (found) {
      pending = found;
      element.hidden = false;
      place(found);
      return;
    }
    element.hidden = true;
    if (!keepWhile()) pending = undefined;
  }

  document.addEventListener('selectionchange', () => {
    frame ??= requestAnimationFrame(look);
  });
  // A scroll moves the text away from the button, and a key or click can
  // switch the view under it.
  const again = () => {
    if (!element.hidden) frame ??= requestAnimationFrame(look);
  };
  for (const kind of ['scroll', 'keydown', 'pointerup'])
    document.addEventListener(kind, again, { capture: true, passive: true });

  function take(): Rememberable | undefined {
    const chosen = pending;
    pending = undefined;
    element.hidden = true;
    document.getSelection()?.removeAllRanges();
    return chosen;
  }

  return { pending: () => pending, take };
}
