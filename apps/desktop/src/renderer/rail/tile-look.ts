import type { LabelColor, Project } from '@ariadne/contracts';
import { el } from '../dom.ts';

/** The colours a tile can get from its project's name: every one but grey. */
const NAME_COLORS: readonly LabelColor[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
];

/**
 * The colour picked from a project's name: the same name always gets the
 * same colour, on every computer, so a tile never changes on its own.
 */
export function colorFromName(name: string): LabelColor {
  // FNV-1a over the name's characters, without case or outer spaces.
  let hash = 0x811c9dc5;
  for (const unit of name.trim().toLowerCase()) {
    hash ^= unit.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return NAME_COLORS[hash % NAME_COLORS.length] ?? 'blue';
}

/** A project's tile colour: the one chosen, or the one from its name. */
export function tileColor(
  project: Pick<Project, 'name' | 'color'>,
): LabelColor {
  return project.color ?? colorFromName(project.name);
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first whole character of `text`: an accent or emoji stays whole. */
function firstCharacter(text: string): string | undefined {
  const [first] = segmenter.segment(text.trim());
  return first?.segment;
}

/**
 * What a project's tile shows: the first character of its icon (an icon
 * typed before the picker could be longer), or else the first letter of its
 * name in upper case.
 */
export function tileText(project: Pick<Project, 'name' | 'icon'>): string {
  const icon = firstCharacter(project.icon);
  if (icon) return icon;
  return firstCharacter(project.name)?.toLocaleUpperCase() ?? '?';
}

/**
 * Gives `element` the look of `project`'s tile: its colour and its icon or
 * first letter, which screen readers skip (the element carries the name).
 */
export function paintTile(element: HTMLElement, project: Project): void {
  element.classList.add('rail-tile');
  element.dataset.color = tileColor(project);
  const mark = el('span', {
    className: project.icon ? 'rail-tile-icon' : 'rail-tile-letter',
    textContent: tileText(project),
  });
  mark.setAttribute('aria-hidden', 'true');
  element.replaceChildren(mark);
}

/** The rail's two lists of projects, each in rail order. */
export interface RailSections {
  pinned: Project[];
  others: Project[];
}

/** Splits projects into the pinned ones and the rest, keeping their order. */
export function railSections(projects: readonly Project[]): RailSections {
  const sorted = [...projects].sort((a, b) => a.position - b.position);
  return {
    pinned: sorted.filter((project) => project.pinned),
    others: sorted.filter((project) => !project.pinned),
  };
}
