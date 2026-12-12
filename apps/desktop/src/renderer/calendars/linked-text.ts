import { el } from '../dom.ts';

/** A web address in running text, up to a space or a character links don't hold. */
const LINK = /https?:\/\/[^\s<>"'`]+/gi;
/** Punctuation that ends a sentence rather than the link before it. */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?']);

/** `text` without the sentence's punctuation at its end. */
function withoutPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && TRAILING.has(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** A link's address without what ends the sentence around it. */
function trimmed(link: string): string {
  let out = withoutPunctuation(link);
  // "(see https://x.y/z)": a closing bracket without its opening one is
  // the sentence's, not the link's.
  const opens = out.split('(').length - 1;
  let closes = out.split(')').length - 1;
  while (out.endsWith(')') && closes > opens) {
    out = withoutPunctuation(out.slice(0, -1));
    closes -= 1;
  }
  return out;
}

/**
 * `text` as text nodes, with every web address in it an `<a>` that opens
 * with `open`. The text never becomes markup: it reaches the page only as
 * text, whatever it holds.
 */
export function linkedText(
  text: string,
  open: (url: string) => void,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    const link = trimmed(match[0]);
    let url: string;
    try {
      url = new URL(link).href;
    } catch {
      continue;
    }
    fragment.append(text.slice(at, match.index));
    const anchor = el('a', { href: url, textContent: link });
    anchor.addEventListener('click', (event) => {
      event.preventDefault();
      open(url);
    });
    fragment.append(anchor);
    at = match.index + link.length;
  }
  fragment.append(text.slice(at));
  return fragment;
}

/** Change the words around a focused link without detaching it. */
export function updateLinkedText(
  box: HTMLElement,
  text: string,
  open: (url: string) => void,
): void {
  if (box.textContent === text) return;
  const next = linkedText(text, open);
  const focused = document.activeElement;
  if (focused instanceof HTMLAnchorElement && focused.parentNode === box) {
    const match = [...next.querySelectorAll('a')].find(
      (a) => a.href === focused.href,
    );
    if (match) {
      while (focused.previousSibling) focused.previousSibling.remove();
      while (focused.nextSibling) focused.nextSibling.remove();
      while (match.previousSibling) focused.before(next.firstChild!);
      while (match.nextSibling) focused.after(next.lastChild!);
      focused.textContent = match.textContent;
      return;
    }
  }
  box.replaceChildren(next);
}
