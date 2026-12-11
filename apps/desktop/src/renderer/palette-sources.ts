import {
  MAX_NARROWED_HITS,
  type ConversationSearchHit,
  type SearchKind,
  type SearchSpan,
} from '@ariadne/contracts';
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
export const MAX_CHAT_HITS = 5;

/** Said after a conversation's title in the palette. */
export const CHAT_TAG = 'Chat';

/** A chat conversation as a palette row. */
export const chatHit = (hit: ConversationSearchHit): PaletteHit => ({
  kind: 'chat',
  id: hit.id,
  title: hit.title,
  snippet: hit.snippet,
  tag: CHAT_TAG,
});

/** The kinds the host searches by words; files are searched apart. */
type HostKind = Exclude<SearchKind, 'file'>;

/** How many of each kind one search asks the host for; 0 for none. */
export type SourceLimits = Record<HostKind, number>;

/**
 * How many rows of each kind a search with `filters` lists: one kind up to
 * `MAX_NARROWED_HITS`, or the usual mix. Mail, chats and sites belong to
 * no project, so a project leaves them out.
 */
export function sourceLimits(filters: SearchFilters): SourceLimits {
  const { kind, project } = filters;
  const mix: SourceLimits = {
    page: MAX_HITS,
    task: MAX_TASK_HITS,
    chat: project ? 0 : MAX_CHAT_HITS,
    mail: project ? 0 : MAX_MAIL_HITS,
    web: project ? 0 : MAX_SITE_HITS,
  };
  if (kind === undefined) return mix;
  return {
    page: 0,
    task: 0,
    chat: 0,
    mail: 0,
    web: 0,
    ...(kind === 'file' || mix[kind] === 0
      ? {}
      : { [kind]: MAX_NARROWED_HITS }),
  };
}

/** Local midnight at the start of `day` (YYYY-MM-DD), as an ISO time. */
function dayStart(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toISOString();
}

/** The span the host keeps to: from the start of `after`, before `before`. */
export function hostSpan({ after, before }: SearchFilters): SearchSpan {
  return {
    ...(after ? { after: dayStart(after.day) } : {}),
    ...(before ? { before: dayStart(before.day) } : {}),
  };
}

type Api = Pick<AriadneBridge, 'call'>;

/**
 * Asks the host for every kind `query` lists, at once, and puts them in
 * the palette's order: tasks, pages, conversations, mail, sites. One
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
    ask(limits.mail, () =>
      api.call('mail.search', { ...scoped, limit: limits.mail }),
    ),
    ask(limits.web, () =>
      api.call('browserHistory.suggest', { ...scoped, limit: limits.web }),
    ),
  ]);
  const [tasks, pages, chats, mail, sites] = answers;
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
    ...value(mail).map(mailHit),
    ...value(sites).map(siteHit),
  ];
}
