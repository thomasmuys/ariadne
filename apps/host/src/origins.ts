import type { PageVersionAuthor, TaskActor } from '@ariadne/contracts';

/** Origin of edits the AI panel makes, so every client hears about them. */
export const AI_ORIGIN = Symbol('ai');

/** Origin of edits an outside agent makes through MCP. */
export const AGENT_ORIGIN = Symbol('agent');

/**
 * Origin of changes made on someone's behalf away from their own window:
 * the assistant's or an agent run's tools, or the user taking back what the
 * assistant did. Task activity names `actor`.
 */
export class ActorOrigin {
  readonly actor: TaskActor;

  constructor(actor: TaskActor) {
    this.actor = actor;
  }
}

/** The user, acting through something other than their window (an undo). */
export const USER_ORIGIN = new ActorOrigin({ kind: 'user' });

/**
 * Origin of an assistant's suggestion a window took (Ask AI's Replace): the
 * assistant's change, sent by `connection`, which already has it.
 */
export class TakenSuggestion {
  readonly connection: unknown;
  constructor(connection: unknown) {
    this.connection = connection;
  }
}

/** True for changes the AI or an agent made, which editors let the user undo. */
export function isAutomated(origin: unknown): boolean {
  if (origin instanceof ActorOrigin) return origin.actor.kind !== 'user';
  return (
    origin === AI_ORIGIN ||
    origin === AGENT_ORIGIN ||
    origin instanceof TakenSuggestion
  );
}

/** The client a change from `origin` came from, which needs no echo of it. */
export function senderOf(origin: unknown): unknown {
  return origin instanceof TakenSuggestion ? origin.connection : origin;
}

/** Who a page or row names for each kind of task actor. */
export const ACTOR_AUTHORS: Record<TaskActor['kind'], PageVersionAuthor> = {
  user: 'user',
  assistant: 'ai',
  agent: 'agent',
};

/** Who a page's history names for a change from `origin`. */
export function authorOf(origin: unknown): PageVersionAuthor {
  if (origin instanceof ActorOrigin) return ACTOR_AUTHORS[origin.actor.kind];
  if (origin === AI_ORIGIN || origin instanceof TakenSuggestion) return 'ai';
  if (origin === AGENT_ORIGIN) return 'agent';
  return 'user';
}

/** Who task activity names for a change from `origin`. */
export function actorOf(origin: unknown): TaskActor {
  if (origin instanceof ActorOrigin) return origin.actor;
  if (origin === AI_ORIGIN) return { kind: 'assistant' };
  if (origin === AGENT_ORIGIN)
    return { kind: 'agent', name: null, runId: null };
  // A window's connection, or the host itself on the user's behalf.
  return { kind: 'user' };
}
