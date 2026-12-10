import type { ShareSource } from '../../browser-tabs/site-permissions.ts';
import { el } from '../dom.ts';

export interface SharePicker {
  /** The list of screens and windows, as radio buttons. */
  root: HTMLElement;
  /** The id of the source picked, if any. */
  picked(): string | undefined;
  /** Frees the pictures; the picker is not used again. */
  dispose(): void;
}

/** Name of each picker's radio group, so two pickers never share one. */
let nextGroup = 1;

/**
 * The screens and windows a page may be shown, with a picture of each:
 * screens first, then windows. Nothing is picked at first, so sharing is
 * always a choice. `onPick` hears each pick.
 */
export function createSharePicker(
  sources: readonly ShareSource[],
  onPick: () => void,
): SharePicker {
  const group = `share-source-${nextGroup++}`;
  const urls: string[] = [];
  const root = el('div', { className: 'browser-share-sources' });
  root.setAttribute('role', 'radiogroup');
  root.setAttribute('aria-label', 'Screen or window to share');
  const ordered = [
    ...sources.filter((source) => source.kind === 'screen'),
    ...sources.filter((source) => source.kind === 'window'),
  ];
  for (const source of ordered) {
    const input = el('input', { type: 'radio', name: group, value: source.id });
    input.addEventListener('change', onPick);
    const url = thumbnailUrl(source.thumbnail);
    if (url) urls.push(url);
    const picture = url
      ? el('img', { src: url, alt: '' })
      : el('span', { className: 'browser-share-blank' });
    picture.classList.add('browser-share-picture');
    const name = el('span', {
      className: 'browser-share-name',
      textContent: source.name || 'Untitled window',
    });
    root.append(
      el('label', { className: 'browser-share-source' }, input, picture, name),
    );
  }

  return {
    root,
    picked: () => root.querySelector<HTMLInputElement>('input:checked')?.value,
    dispose() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.length = 0;
    },
  };
}

/** A picture's base64 JPEG as an object URL (the window allows `blob:` images only). */
function thumbnailUrl(base64: string): string | undefined {
  if (!base64) return undefined;
  try {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  } catch {
    // Not base64: the source is listed without its picture.
    return undefined;
  }
}
