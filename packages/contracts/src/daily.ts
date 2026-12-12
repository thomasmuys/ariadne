import { z } from 'zod';
import { Page, PageId, PageTitle } from './pages.ts';

/** A calendar day in the user's own time zone, `2026-12-09`. */
export const DailyDate = z.iso.date();
export type DailyDate = z.infer<typeof DailyDate>;

/**
 * Title of the template page used for new daily notes, ignoring case. Without
 * one, the Daily note starter is used.
 */
export const DAILY_TEMPLATE_TITLE = 'Daily note';

/** Title of the page daily notes are created under. */
export const DAILY_PARENT_TITLE = 'Daily notes';

/** One day's note. */
export const DailyNote = z.object({ date: DailyDate, pageId: PageId });
export type DailyNote = z.infer<typeof DailyNote>;

/** A daily note's title, such as `Wednesday 9 December 2026`. */
export function dailyTitle(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(`${day}T00:00:00Z`))
    .replace(',', '');
}

export const DailyMethods = {
  /** Every daily note, oldest first. */
  'daily.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(DailyNote),
  },
  /**
   * The note for `date`, made first if there is none: from the user's
   * "Daily note" template if there is one, else from the starter, titled
   * `title`, at the top of the Daily notes page.
   */
  'daily.open': {
    params: z.object({ date: DailyDate, title: PageTitle }),
    result: z.object({ page: Page, created: z.boolean() }),
  },
} as const;
