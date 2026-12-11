import { z } from 'zod';
import type { EventRef } from './event-details.ts';

/** The meeting main asks to show, after a click on its notification. */
const OpenedEvent = z.object({
  calendarId: z.string(),
  id: z.string(),
  start: z.iso.datetime(),
});

/**
 * The meeting a notification's click names (`{ calendarId, id, start }` as
 * JSON), or undefined when the text is not one.
 */
export function openedEvent(
  text: string,
): (EventRef & { start: string }) | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = OpenedEvent.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
