type Props<K extends keyof HTMLElementTagNameMap> = Partial<
  HTMLElementTagNameMap[K]
> & { className?: string };

/** An element with its properties set and its children added. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

/** A plain button (not a form's submit button) that calls `onClick`. */
export function button(
  text: string,
  onClick: (event: MouseEvent) => void,
  props: Props<'button'> = {},
): HTMLButtonElement {
  const element = el('button', { type: 'button', textContent: text, ...props });
  element.addEventListener('click', onClick);
  return element;
}

/** A field with a caret: a text input or a textarea. */
export function isTextField(
  node: Element | null,
): node is HTMLInputElement | HTMLTextAreaElement {
  return (
    node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
  );
}

/** Redraws inside `area`, then focuses the row (by `data-focus-key`) that had focus. */
export function keepingFocus(area: HTMLElement, redraw: () => void): void {
  const focused = area.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.focusKey
    : undefined;
  redraw();
  if (focused) {
    area
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`)
      ?.focus();
  }
}

let made = 0;

/** An id no other element in the window has, for a view shown more than once. */
export function uniqueId(prefix: string): string {
  made += 1;
  return `${prefix}-${made}`;
}
