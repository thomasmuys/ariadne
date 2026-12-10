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

export function option(text: string, value: string): HTMLOptionElement {
  return el('option', { textContent: text, value });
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
