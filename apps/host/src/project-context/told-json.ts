import { Told } from '@ariadne/contracts';

/** A stored `told` (a run's, a chat reply's), or null for none or unreadable. */
export function readTold(stored: string | null): Told | null {
  if (stored === null) return null;
  try {
    const parsed = Told.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
