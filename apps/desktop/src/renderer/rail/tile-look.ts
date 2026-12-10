import type { LabelColor, Project } from '@ariadne/contracts';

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

/**
 * What a project's tile shows: its icon, or else the first letter of its
 * name in upper case (a whole character, so an accent or emoji stays whole).
 */
export function tileText(project: Pick<Project, 'name' | 'icon'>): string {
  if (project.icon) return project.icon;
  const [first] = segmenter.segment(project.name.trim());
  return first ? first.segment.toLocaleUpperCase() : '?';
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
