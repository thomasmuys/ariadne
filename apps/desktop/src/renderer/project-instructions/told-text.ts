import {
  MAX_INSTRUCTIONS_BYTES,
  type Told,
  type ToldPage,
} from '@ariadne/contracts';
import { versionTime } from '../history.ts';
import { plural } from '../plural.ts';

/*
 * What the app says about what an agent was told: the rows of a run's
 * What it was told, and the Used line under a chat reply.
 */

/** Opens a page at a version (its History), or just the page for null. */
export type OpenVersion = (pageId: string, versionId: number | null) => void;

/** A page an agent got, to open at the version it got. */
export interface ToldOpen {
  pageId: string;
  versionId: number | null;
}

/** One row of What it was told. */
export interface ToldRow {
  label: string;
  detail: string;
  /** The page to open, at the version it got. */
  open?: ToldOpen;
}

/** The version of a page an agent got, and its size. */
function pageDetail(page: ToldPage, now: Date): string {
  const parts = [
    page.versionAt === null
      ? 'As it was then'
      : `Version of ${versionTime(page.versionAt, now)}`,
    plural(page.chars, 'character'),
  ];
  if (page.cut)
    parts.push(`only the first ${MAX_INSTRUCTIONS_BYTES / 1024} KB went`);
  return parts.join(' · ');
}

const pageRow = (label: string, page: ToldPage, now: Date): ToldRow => ({
  label,
  detail: pageDetail(page, now),
  open: { pageId: page.pageId, versionId: page.versionId },
});

const NOT_RECORDED_TEXT =
  'This run started before Ariadne recorded what agents are told.';

/** When it was last told, as the panel's first line says. */
export function toldWhen(told: Told, now = new Date()): string {
  return `As last told, ${versionTime(told.at, now)}`;
}

/** The rows of What it was told for a run. */
export function runToldRows(told: Told | null, now = new Date()): ToldRow[] {
  if (!told) return [{ label: 'Not recorded', detail: NOT_RECORDED_TEXT }];
  return [
    told.instructions
      ? pageRow('Project instructions', told.instructions, now)
      : {
          label: 'Project instructions',
          detail: 'None: the project had no instructions to follow.',
        },
    {
      label: 'Repository files',
      detail:
        told.files.length === 0
          ? 'None: no instruction files in its folder for this agent.'
          : `${told.files.join(', ')}: the agent reads ${told.files.length === 1 ? 'it' : 'these'} itself.`,
    },
  ];
}

/** A link on a chat reply's Used line. */
export interface UsedLink {
  text: string;
  /** Its tooltip: the version and size. */
  title: string;
  open: ToldOpen;
}

/** The pages a chat reply was told, for its Used line; none for none. */
export function usedLinks(told: Told | null, now = new Date()): UsedLink[] {
  if (!told) return [];
  const links: UsedLink[] = [];
  for (const [text, page] of [
    ['Instructions', told.instructions],
    ['Memory', told.memory],
  ] as const)
    if (page)
      links.push({
        text,
        title: pageDetail(page, now),
        open: { pageId: page.pageId, versionId: page.versionId },
      });
  return links;
}

/**
 * What the notice on a working run says when its project's instructions
 * are no longer what it got: `now` is the project's digest, null for none.
 */
export function changedText(told: Told, now: string | null): string {
  if (now === null)
    return 'This project’s instructions were removed since this run got them.';
  if (told.instructions === null)
    return 'This project has instructions now; this run started without them.';
  return 'Instructions changed since this run started.';
}
