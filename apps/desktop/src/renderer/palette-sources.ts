import {
  daySpan,
  MAX_NARROWED_HITS,
  type ConversationSearchHit,
  type EventSearchHit,
  type RunSearchHit,
  type SearchKind,
  type SearchSpan,
} from '@ariadne/contracts';
import { whenText } from './calendars/event-facts.ts';
import type { AriadneBridge } from '../ipc.ts';
import {
  mailHit,
  MAX_HITS,
  MAX_MAIL_HITS,
  MAX_SITE_HITS,
  MAX_TASK_HITS,
  pageHit,
  siteHit,
  withTaskHits,
  type PaletteHit,
} from './palette.ts';
import type { FilteredQuery } from './search-filters/filter-bar.ts';
import type { SearchFilters } from './search-filters/read-search-filters.ts';

/** Most conversations the palette lists for one search of every kind. */
const MAX_CHAT_HITS = 5;

/** Said after a conversation's title in the palette. */
export const CHAT_TAG = 'Chat';

/** A chat conversation as a palette row. */
const chatHit = (hit: ConversationSearchHit): PaletteHit => ({
  kind: 'chat',
  id: hit.id,
  title: hit.title,
  snippet: hit.snippet,
  tag: CHAT_TAG,
  ...(hit.messageId === null ? {} : { messageId: hit.messageId }),
});

const MAX_EVENT_HITS = 5;

const eventHit = (event: EventSearchHit): PaletteHit => ({
  kind: 'event',
  id: `${event.calendarId}/${event.id}`,
  event,
  title: event.title || 'Busy',
  snippet: [whenText(event), event.location].filter(Boolean).join(' · '),
  tag: 'Event',
});

/** Only the calendar events a search of every kind would list. */
export async function searchEventHits(
  api: Api,
  { words, filters }: FilteredQuery,
): Promise<PaletteHit[]> {
  const limit = sourceLimits(filters).event;
  if (limit <= 0) return [];
  const found = await api.call('calendars.search', {
    query: words,
    ...hostSpan(filters),
    limit,
  });
  return found.map(eventHit);
}

/** Most agent runs the palette lists for one search of every kind. */
const MAX_RUN_HITS = 5;

/** Said after a run's title in the palette. */
export const RUN_TAG = 'Run';

/** An agent run as a palette row: its title and where its words matched. */
const runHit = (hit: RunSearchHit): PaletteHit => ({
  kind: 'run',
  id: hit.id,
  title: hit.title,
  snippet: hit.snippet,
  tag: RUN_TAG,
});

/**
 * The kinds the host searches by words; files are searched apart, and open
 * tabs are the window's own.
 */
type HostKind = Exclude<SearchKind, 'file' | 'tab'>;

/** How many of each kind one search asks the host for; 0 for none. */
type SourceLimits = Record<HostKind, number>;

/**
 * How many rows of each kind a search with `filters` lists: one kind up to
 * `MAX_NARROWED_HITS`, or the usual mix, with up to `MAX_HITS` tasks once
 * a project or span narrows it. Mail, events, chats and sites belong to no
 * project, so a project leaves them out.
 */
function sourceLimits(filters: SearchFilters): SourceLimits {
  const { kind, project, after, before } = filters;
  // A project or a span already narrows: more tasks than the usual few.
  const narrowed =
    project !== undefined || after !== undefined || before !== undefined;
  const mix: SourceLimits = {
    page: MAX_HITS,
    task: narrowed ? MAX_HITS : MAX_TASK_HITS,
    chat: project ? 0 : MAX_CHAT_HITS,
    run: MAX_RUN_HITS,
    event: project ? 0 : MAX_EVENT_HITS,
    mail: project ? 0 : MAX_MAIL_HITS,
    web: project ? 0 : MAX_SITE_HITS,
  };
  if (kind === undefined) return mix;
  return {
    page: 0,
    task: 0,
    chat: 0,
    run: 0,
    event: 0,
    mail: 0,
    web: 0,
    ...(kind === 'file' || kind === 'tab' || mix[kind] === 0
      ? {}
      : { [kind]: MAX_NARROWED_HITS }),
  };
}

/** The span the host keeps to: from the start of `after`, before `before`. */
export const hostSpan = ({ after, before }: SearchFilters): SearchSpan =>
  daySpan({ after: after?.day, before: before?.day });

type Api = Pick<AriadneBridge, 'call'>;

/**
 * Asks the host for every kind `query` lists, at once, and puts them in
 * the palette's order: tasks, pages, conversations, runs, mail, events, sites. One
 * failing kind must not hide the others: it is reported, and only when
 * every kind asked for failed does the search fail.
 */
export async function searchHost(
  api: Api,
  { words, filters }: FilteredQuery,
  onError: (error: unknown) => void,
): Promise<PaletteHit[]> {
  const limits = sourceLimits(filters);
  const span = hostSpan(filters);
  const projectId = filters.project?.id;
  const scoped = { query: words, ...span };
  const ask = <T>(limit: number, call: () => Promise<T[]>) =>
    limit > 0 ? call() : Promise.resolve<T[]>([]);
  const answers = await Promise.allSettled([
    ask(limits.task, () =>
      api.call('tasks.search', {
        ...scoped,
        limit: limits.task,
        ...(projectId ? { projectId } : {}),
      }),
    ),
    ask(limits.page, () =>
      api.call('pages.search', {
        ...scoped,
        limit: limits.page,
        ...(projectId ? { projectId } : {}),
      }),
    ),
    ask(limits.chat, () =>
      api.call('conversations.search', { ...scoped, limit: limits.chat }),
    ),
    ask(limits.run, () =>
      api.call('runs.search', {
        ...scoped,
        limit: limits.run,
        ...(projectId ? { projectId } : {}),
      }),
    ),
    ask(limits.mail, () =>
      api.call('mail.search', { ...scoped, limit: limits.mail }),
    ),
    ask(limits.event, () =>
      api.call('calendars.search', { ...scoped, limit: limits.event }),
    ),
    ask(limits.web, () =>
      api.call('browserHistory.suggest', { ...scoped, limit: limits.web }),
    ),
  ]);
  const [tasks, pages, chats, runs, mail, events, sites] = answers;
  const failed = answers.flatMap((answer) =>
    answer.status === 'rejected' ? [answer.reason as unknown] : [],
  );
  const asked = Object.values(limits).filter((limit) => limit > 0).length;
  if (failed.length > 0 && failed.length === asked) throw failed[0];
  failed.forEach(onError);
  const value = <T>(answer: PromiseSettledResult<T[]>): T[] =>
    answer.status === 'fulfilled' ? answer.value : [];
  return [
    ...withTaskHits(value(tasks), value(pages).map(pageHit)),
    ...value(chats).map(chatHit),
    ...value(runs).map(runHit),
    ...value(mail).map(mailHit),
    ...value(events).map(eventHit),
    ...value(sites).map(siteHit),
  ];
}
