import {
  MAX_INSTRUCTIONS_BYTES,
  type Told,
  type ToldPage,
  type ToldSharedFolder,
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

/** What a cut page says: how much of it went. */
const INSTRUCTIONS_CUT = `only the first ${MAX_INSTRUCTIONS_BYTES / 1024} KB went`;
const MEMORY_CUT = 'only its start went';

/** The version of a page an agent got, and its size. */
function pageDetail(page: ToldPage, now: Date, cutText: string): string {
  const parts = [
    page.versionAt === null
      ? 'As it was then'
      : `Version of ${versionTime(page.versionAt, now)}`,
    plural(page.chars, 'character'),
  ];
  if (page.cut) parts.push(cutText);
  return parts.join(' · ');
}

const pageRow = (label: string, page: ToldPage, now: Date): ToldRow => ({
  label,
  detail: pageDetail(page, now, INSTRUCTIONS_CUT),
  open: { pageId: page.pageId, versionId: page.versionId },
});

const memoryRow = (label: string, page: ToldPage, now: Date): ToldRow => ({
  label,
  detail: pageDetail(page, now, MEMORY_CUT),
  open: { pageId: page.pageId, versionId: page.versionId },
});

/** What a run was told of both Memory pages. */
function memoryRows(told: Told, now: Date): ToldRow[] {
  // Runs from before were sent neither page.
  if (told.projectMemory === undefined)
    return [
      {
        label: 'Memory',
        detail: 'Not sent: this run started before runs got Memory pages.',
      },
    ];
  return [
    told.memory
      ? memoryRow('Your memory', told.memory, now)
      : {
          label: 'Your memory',
          detail:
            'None: your Memory page is empty, or this project doesn’t use it.',
        },
    told.projectMemory
      ? memoryRow('Project memory', told.projectMemory, now)
      : {
          label: 'Project memory',
          detail: 'None: the project’s Memory page was empty.',
        },
  ];
}

/** What a run was told of its project's shared folder, if it has one. */
function sharedRow(shared: ToldSharedFolder | null | undefined): ToldRow[] {
  // A project with none, or a run from before, shows no row.
  if (!shared) return [];
  const detail = {
    sent: `${shared.path}: it may read and write there.`,
    missing: `${shared.path} wasn’t there, so it started without it.`,
    cloud: 'Not sent: a cloud run can’t reach a folder on this computer.',
  }[shared.state];
  return [{ label: 'Shared files', detail }];
}

const NOT_RECORDED_TEXT =
  'Ariadne has no record of what this run’s agent was told: it started before Ariadne kept one, or never started.';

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
    ...memoryRows(told, now),
    ...sharedRow(told.sharedFolder),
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
  for (const [text, page, cutText] of [
    ['Instructions', told.instructions, INSTRUCTIONS_CUT],
    ['Memory', told.memory, MEMORY_CUT],
    ['Project memory', told.projectMemory ?? null, MEMORY_CUT],
  ] as const)
    if (page)
      links.push({
        text,
        title: pageDetail(page, now, cutText),
        open: { pageId: page.pageId, versionId: page.versionId },
      });
  return links;
}

/** The repository files a chat reply was sent, for its Used line; none for none. */
export function usedFiles(
  told: Told | null,
): { text: string; title: string; partial: boolean }[] {
  if (!told) return [];
  const leftOut = told.leftOut ?? [];
  return told.files.map((file, index) => {
    const cut = told.cutFiles?.find((each) => each.index === index);
    return {
      partial: !!cut,
      text: cut ? `${file} (first part only)` : file,
      title: [
        cut
          ? `The chat received the first ${plural(cut.chars, 'character')} of this file`
          : 'The repository’s instruction files it was sent, as they were then',
        ...(leftOut.length > 0
          ? [`Left out to keep it short: ${leftOut.join(', ')}`]
          : []),
      ].join('. '),
    };
  });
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
