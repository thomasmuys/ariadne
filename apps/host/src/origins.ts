import type { PageVersionAuthor } from '@ariadne/contracts';

/** Origin of edits the AI panel makes, so every client hears about them. */
export const AI_ORIGIN = Symbol('ai');

/** Origin of edits an outside agent makes through MCP. */
export const AGENT_ORIGIN = Symbol('agent');

/** True for changes the AI or an agent made, which editors let the user undo. */
export function isAutomated(origin: unknown): boolean {
  return origin === AI_ORIGIN || origin === AGENT_ORIGIN;
}

/** Who a page's history names for a change from `origin`. */
export function authorOf(origin: unknown): PageVersionAuthor {
  if (origin === AI_ORIGIN) return 'ai';
  if (origin === AGENT_ORIGIN) return 'agent';
  return 'user';
}
