/** Icons the picker offers, with the names buttons are read out by. */
export const SUGGESTED_ICONS: readonly (readonly [icon: string, name: string])[] =
  [
    ['📄', 'Page'],
    ['📝', 'Notes'],
    ['📌', 'Pin'],
    ['📚', 'Books'],
    ['💡', 'Idea'],
    ['🎯', 'Goal'],
    ['🚀', 'Launch'],
    ['⭐', 'Star'],
    ['✅', 'Done'],
    ['🐞', 'Bug'],
    ['🔧', 'Tools'],
    ['⚙️', 'Settings'],
    ['🎮', 'Game'],
    ['🎨', 'Art'],
    ['🎵', 'Music'],
    ['🧪', 'Experiment'],
    ['🗺️', 'Map'],
    ['🧩', 'Puzzle'],
    ['📅', 'Calendar'],
    ['📊', 'Chart'],
    ['💬', 'Talk'],
    ['🔒', 'Private'],
    ['❤️', 'Heart'],
    ['🏠', 'Home'],
  ];

/** Longest icon the host accepts, in UTF-16 units (`ProjectIcon`). */
const MAX_ICON_LENGTH = 16;

/**
 * The first symbol of typed or pasted text, as one icon: `🎮 game` gives
 * `🎮`, and a family emoji joined from several stays whole. Empty for
 * blank text, or a symbol too long to store.
 */
export function firstSymbol(text: string): string {
  const trimmed = text.trim().slice(0, 64);
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { segment } of segments.segment(trimmed)) {
    return segment.length <= MAX_ICON_LENGTH ? segment : '';
  }
  return '';
}
