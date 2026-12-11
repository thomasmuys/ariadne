/*
 * Mermaid makes an SVG as wide as its container. The page shows it as an
 * image at its own size instead, so the frame that draws it sets that size
 * (diagram-frame.ts). Parsing SVG with styles in the window would trip its
 * policy against inline styles, so this runs in the frame only.
 */

/** What the frame hands back for a drawn diagram. */
export interface SizedSvg {
  svg: string;
  /** The title the source gave it (`accTitle`), if any. */
  title?: string;
}

/** The SVG at its own size, with its title; undefined when it is no SVG. */
export function sized(svg: string): SizedSvg | undefined {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.nodeName !== 'svg') return undefined;
  const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const [, , width, height] = box;
  if (width && height && width > 0 && height > 0) {
    root.setAttribute('width', String(Math.ceil(width)));
    root.setAttribute('height', String(Math.ceil(height)));
    root.removeAttribute('style');
  }
  const title = root.querySelector(':scope > title')?.textContent.trim();
  return {
    svg: new XMLSerializer().serializeToString(root),
    ...(title ? { title } : {}),
  };
}
