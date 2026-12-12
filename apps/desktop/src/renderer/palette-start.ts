import type { RecentItem } from '@ariadne/contracts';
import type { Command } from './commands/registry.ts';
import { CHAT_TAG, RUN_TAG } from './palette-sources.ts';
import { subjectLine } from './mail/sender.ts';
import { commandHit, MAIL_TAG, type PaletteHit } from './palette.ts';
import { TASK_KEY_COMMANDS } from './task-keys/task-key-commands.ts';

/** Most items the palette lists under Recent before anything is typed. */
export const MAX_RECENT_HITS = 8;

/** Most actions the palette suggests before anything is typed. */
const MAX_SUGGESTED_HITS = 5;

/** The palette's headings before anything is typed. */
const RECENT_SECTION = 'Recent';
const SUGGESTED_SECTION = 'Suggested';

/** An item from the sidebar's Recent as a palette row, tagged like a search hit. */
function openedHit(item: RecentItem): PaletteHit {
  const { id, title } = item;
  switch (item.kind) {
    case 'conversation':
      return { kind: 'chat', id, title, snippet: '', tag: CHAT_TAG };
    case 'mail':
      return {
        kind: 'mail',
        id,
        title: subjectLine(title),
        snippet: '',
        tag: MAIL_TAG,
      };
    case 'run':
      return { kind: 'run', id, title, snippet: '', tag: RUN_TAG };
    case 'page':
    case 'task':
      return {
        kind: item.kind,
        id,
        title,
        snippet: '',
        ...(item.key ? { key: item.key } : {}),
      };
  }
}

/** The palette's kind for a Recent item: a conversation is a `chat` row. */
const hitKey = (kind: string, id: string) =>
  `${kind === 'conversation' ? 'chat' : kind}:${id}`;

export interface RecentInput {
  /** What the user opened lately, latest first (the sidebar's Recent). */
  opened: readonly RecentItem[];
  /** Pages edited lately, latest first: they fill the list when few were opened. */
  edited: readonly PaletteHit[];
  /** Left out: the item in front now, and items of archived projects. */
  skip(item: { kind: string; id: string }): boolean;
}

/**
 * What the palette lists under Recent: the items opened lately, then pages
 * edited lately to fill it, each once, up to `MAX_RECENT_HITS`.
 */
export function recentHits({
  opened,
  edited,
  skip,
}: RecentInput): PaletteHit[] {
  const listed = new Set<string>();
  const hits: PaletteHit[] = [];
  const add = (key: string, hit: PaletteHit) => {
    if (hits.length >= MAX_RECENT_HITS || listed.has(key)) return;
    listed.add(key);
    hits.push({ ...hit, section: RECENT_SECTION });
  };
  for (const item of opened) {
    if (!skip(item)) add(hitKey(item.kind, item.id), openedHit(item));
  }
  for (const page of edited) {
    if (!skip(page)) add(hitKey(page.kind, page.id), page);
  }
  return hits;
}

/** Where the window is, as far as suggestions care. */
export interface SuggestionPlace {
  /** The view in front: `page`, `tasks`, `mail`, `runs` and so on. */
  view: string;
  /** Whether a page is open in the page view. */
  hasPage: boolean;
  /** The chosen project's name; undefined for All projects. */
  project: string | undefined;
  /** Whether the assistant panel shows beside the page already. */
  assistantOpen: boolean;
}

/** A command the palette suggests, under the name it has there. */
interface Suggestion {
  id: string;
  title?: string;
}

/**
 * Actions on the task with focus in Tasks (or the selected tasks): they
 * can run only while there is one, and then come first.
 */
const TASK_ACTIONS: readonly string[] = TASK_KEY_COMMANDS;

/** What each view suggests first; the rest of the list follows. */
const BY_VIEW: Partial<Record<string, readonly string[]>> = {
  page: ['assistant.toggle', 'tasks.new'],
  tasks: [...TASK_ACTIONS, 'tasks.new', 'runs.start'],
  mail: ['mail.new', 'tasks.new'],
  runs: ['runs.start', 'tasks.new'],
  chat: ['page.new', 'tasks.new'],
};

/** Suggested in every view, after that view's own. */
const EVERYWHERE = ['tasks.new', 'today.open', 'page.new', 'assistant.toggle'];

/**
 * The commands worth offering where the user is, in order, named for the
 * place: New task names the chosen project, and beside a page the
 * assistant is asked about it. The assistant is not offered where it shows
 * already, since its command would close it.
 */
export function suggestions(place: SuggestionPlace): Suggestion[] {
  const ids = [...(BY_VIEW[place.view] ?? []), ...EVERYWHERE];
  const unique = ids.filter((id, index) => ids.indexOf(id) === index);
  return unique
    .filter(
      (id) =>
        id !== 'assistant.toggle' ||
        (place.view !== 'chat' && !place.assistantOpen),
    )
    .map((id) => {
      if (id === 'tasks.new' && place.project) {
        return { id, title: `New task in ${place.project}` };
      }
      if (id === 'assistant.toggle' && place.view === 'page' && place.hasPage) {
        return { id, title: 'Ask the assistant about this page' };
      }
      return { id };
    });
}

/**
 * The suggested commands that can run now, as palette rows under
 * Suggested, up to `MAX_SUGGESTED_HITS`.
 */
export function suggestedHits(
  place: SuggestionPlace,
  commands: readonly Command[],
  mac: boolean,
): PaletteHit[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const hits = suggestions(place).flatMap(({ id, title }) => {
    const command = byId.get(id);
    if (!command) return [];
    const hit = commandHit(command, mac);
    return [
      { ...hit, ...(title ? { title } : {}), section: SUGGESTED_SECTION },
    ];
  });
  // A task's actions all show, so Ctrl+K on a task lists each of them.
  const onTask = TASK_ACTIONS.includes(hits[0]?.id ?? '');
  return hits.slice(0, onTask ? TASK_ACTIONS.length : MAX_SUGGESTED_HITS);
}

/**
 * What the palette lists before anything is typed: Recent, then
 * Suggested; actions on a task with focus come before Recent, since Ctrl+K
 * on a task asks what to do with it.
 */
export function startOrder(
  recent: readonly PaletteHit[],
  suggested: readonly PaletteHit[],
): PaletteHit[] {
  const onTask = suggested.some((hit) => TASK_ACTIONS.includes(hit.id));
  return onTask ? [...suggested, ...recent] : [...recent, ...suggested];
}
