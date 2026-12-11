import type { Shortcut, ShortcutTarget } from '@ariadne/contracts';
import type { Command } from './commands/registry.ts';
import { CHAT_TAG } from './palette-sources.ts';
import { commandHit, type PaletteHit } from './palette.ts';

/** Most items the palette lists under Recent before anything is typed. */
export const MAX_RECENT_HITS = 8;

/** Most actions the palette suggests before anything is typed. */
export const MAX_SUGGESTED_HITS = 5;

/** The palette's headings before anything is typed. */
export const RECENT_SECTION = 'Recent';
export const SUGGESTED_SECTION = 'Suggested';

/** A page, task or conversation from the sidebar's Recent as a palette row. */
function openedHit(item: Shortcut): PaletteHit {
  const { id, title } = item;
  if (item.kind === 'conversation') {
    return { kind: 'chat', id, title, snippet: '', tag: CHAT_TAG };
  }
  return {
    kind: item.kind,
    id,
    title,
    snippet: '',
    ...(item.key ? { key: item.key } : {}),
  };
}

/** The palette's kind for a Recent item: a conversation is a `chat` row. */
const hitKey = (kind: string, id: string) =>
  `${kind === 'conversation' ? 'chat' : kind}:${id}`;

export interface RecentInput {
  /** What the user opened lately, latest first (the sidebar's Recent). */
  opened: readonly Shortcut[];
  /** Pages edited lately, latest first: they fill the list when few were opened. */
  edited: readonly PaletteHit[];
  /** Left out: the item in front now, and items of archived projects. */
  skip(item: ShortcutTarget | PaletteHit): boolean;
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

/** What each view suggests first; the rest of the list follows. */
const BY_VIEW: Partial<Record<string, readonly string[]>> = {
  page: ['assistant.toggle', 'tasks.new'],
  tasks: ['tasks.new', 'runs.start'],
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
  return suggestions(place)
    .flatMap(({ id, title }) => {
      const command = byId.get(id);
      if (!command) return [];
      const hit = commandHit(command, mac);
      return [
        { ...hit, ...(title ? { title } : {}), section: SUGGESTED_SECTION },
      ];
    })
    .slice(0, MAX_SUGGESTED_HITS);
}
