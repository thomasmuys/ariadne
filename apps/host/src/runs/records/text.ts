/** Longest text kept from one message the agent wrote. */
export const MAX_TEXT_CHARS = 50_000;
/** Longest tool input or result kept. Runs read whole files; keep a glimpse. */
export const MAX_TOOL_CHARS = 4_000;

/** Longest error shown. */
export const MAX_ERROR_CHARS = 1_000;

export function cap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** A value as JSON, cut to `max`; empty when it has no JSON form. */
export function json(value: unknown, max: number): string {
  try {
    // Undefined for a function or `undefined`, whatever the type says.
    const text = JSON.stringify(value) as string | undefined;
    return cap(text ?? '', max);
  } catch {
    return '';
  }
}

/** The message of something thrown, which need not be an `Error`. */
export function thrownText(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.message;
  // An object's own `toString` says nothing (`[object Object]`); show its JSON.
  if (typeof thrown === 'object' && thrown !== null)
    return json(thrown, MAX_ERROR_CHARS);
  if (typeof thrown === 'function') return 'a function';
  return String(thrown);
}

/** The first line of a prompt, as a run's title. */
export function runTitle(prompt: string): string {
  const line = prompt.split(/\r?\n|\r|\u2028|\u2029/).find((l) => l.trim());
  return cap((line ?? prompt).trim(), 120);
}
