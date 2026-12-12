import { el } from '../dom.ts';

/** One part of a share bar: how much, and its colour role (`chart-1`). */
export interface SharePart {
  value: number;
  color: string;
}

/**
 * A thin bar split into parts by their share of `whole`, on a track that
 * shows what is left: a tool's share of the cost, or tokens by type. Only
 * a picture: the numbers beside it say the same in words, so screen
 * readers skip it.
 */
export function shareBar(
  parts: readonly SharePart[],
  whole = parts.reduce((sum, part) => sum + part.value, 0),
): HTMLElement {
  const bar = el('div', { className: 'share-bar' });
  bar.setAttribute('aria-hidden', 'true');
  for (const part of parts) {
    if (!(part.value > 0) || !(whole > 0)) continue;
    const fill = el('span', { className: 'share-bar-part' });
    fill.style.width = `${Math.min(100, (part.value / whole) * 100)}%`;
    fill.style.background = `var(--${part.color})`;
    bar.append(fill);
  }
  return bar;
}
