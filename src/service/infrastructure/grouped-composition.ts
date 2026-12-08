import { randomUUID } from 'node:crypto';
import {
  groupReferenceSchema,
  groupedCommandSchema,
} from '../../contracts/grouped.ts';
import type { GroupedStepResult, GroupedWrite } from '../../contracts/grouped.ts';
import type { Actor, Authorization } from '../application.ts';
import { authorshipOf } from '../attribution.ts';
import { SqliteNoteRepository } from '../modules/content/infrastructure/index.ts';
import { SqliteContainerRepository } from '../modules/content/infrastructure/index.ts';
import { SqliteMembershipRepository } from '../modules/relationships/infrastructure/index.ts';
import type { SqliteStore } from './sqlite-store.ts';
import { createLocalNoteOperations } from './note-composition.ts';
import { createLocalWorkspaceOperations } from './workspace-composition.ts';

class GroupAbort {
  constructor(readonly response: GroupedWrite) {}
}

type CreatedItem = { kind: 'note' | 'container'; itemId: string };

/** Coordinates one SQLite transaction; owning operations retain all write rules. */
export function createLocalGroupedOperations(
  store: SqliteStore,
  actor: Actor,
  authorization: Authorization,
) {
  const noteRepository = new SqliteNoteRepository(store);
  const containerRepository = new SqliteContainerRepository(store);
  const membershipRepository = new SqliteMembershipRepository(store);
  const notes = createLocalNoteOperations(store, actor, authorization, noteRepository);
  const { containers, memberships } = createLocalWorkspaceOperations(
    store, actor, authorization,
    { containers: containerRepository, memberships: membershipRepository },
  );

  function reject(
    stepId: string | null,
    reason: string,
    failureStatus?: Extract<GroupedWrite, { status: 'rejected' }>['failureStatus'],
  ): never {
    throw new GroupAbort({
      status: 'rejected', stepId, reason,
      ...(failureStatus === undefined ? {} : { failureStatus }),
    });
  }
  function commandObject(value: unknown, stepId: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      reject(stepId, 'Invalid grouped command');
    return value as Record<string, unknown>;
  }
  function resolve(
    value: unknown,
    expected: 'note' | 'container' | 'item',
    prior: Map<string, CreatedItem>,
    stepId: string,
  ): unknown {
    if (typeof value === 'string') return value;
    const reference = groupReferenceSchema.safeParse(value);
    if (!reference.success) reject(stepId, 'Invalid item reference');
    const item = prior.get(reference.data.step);
    if (!item) reject(stepId, 'Item reference must name an earlier create step');
    if (expected !== 'item' && item.kind !== expected)
      reject(stepId, 'Item reference has the wrong kind');
    return item.itemId;
  }
  function resolvedCommand(
    kind: 'note' | 'container' | 'membership',
    input: unknown,
    prior: Map<string, CreatedItem>,
    stepId: string,
  ): Record<string, unknown> {
    const command = commandObject(input, stepId);
    if (kind === 'note' && command.kind === 'save')
      return { ...command, itemId: resolve(command.itemId, 'note', prior, stepId) };
    if (kind === 'container' && (command.kind === 'delete' || command.kind === 'restore'))
      return { ...command, itemId: resolve(command.itemId, 'container', prior, stepId) };
    if (kind === 'membership')
      return {
        ...command,
        containerId: resolve(command.containerId, 'container', prior, stepId),
        memberId: resolve(command.memberId, 'item', prior, stepId),
      };
    return command;
  }

  return {
    execute(input: unknown): GroupedWrite {
      const admitted = groupedCommandSchema.safeParse(input);
      if (!admitted.success)
        return { status: 'rejected', stepId: null, reason: 'Invalid grouped change set' };
      const steps = admitted.data.steps;
      const ids = new Set(steps.map((step) => step.stepId));
      if (ids.size !== steps.length)
        return { status: 'rejected', stepId: null, reason: 'Duplicate step ID' };
      const groupId = randomUUID();
      const authorship = authorshipOf(actor);
      try {
        return store.transaction((session): GroupedWrite => {
          session.run(
            'INSERT INTO grouped_change_sets (id,actor,occurred_at,step_count,authorship_kind,external_session_id) VALUES (?,?,?,?,?,?)',
            [groupId, authorship.identity, new Date().toISOString(), steps.length,
              authorship.kind, authorship.externalSessionId],
          );
          const noteTransaction = noteRepository.bind(session);
          const containerTransaction = containerRepository.bind(session);
          const membershipTransaction = membershipRepository.bind(session);
          const prior = new Map<string, CreatedItem>();
          const results: GroupedStepResult[] = [];
          for (const [index, step] of steps.entries()) {
            const command = resolvedCommand(step.kind, step.command, prior, step.stepId);
            const group = { id: groupId, step: index + 1 };
            if (step.kind === 'note') {
              const result = notes.executeInTransaction(command, noteTransaction, group);
              if (result.status !== 'saved')
                reject(step.stepId, result.status === 'replayed' ? 'Grouped replay is unavailable' : 'Note step failed; no steps committed', result.status);
              results.push({ stepId: step.stepId, kind: 'note', result });
              if (command.kind === 'create') prior.set(step.stepId, { kind: 'note', itemId: result.note.itemId });
            } else if (step.kind === 'container') {
              const result = containers.executeInTransaction(command, containerTransaction, group);
              if (result.status !== 'saved')
                reject(step.stepId, result.status === 'replayed' ? 'Grouped replay is unavailable' : 'Container step failed; no steps committed', result.status);
              results.push({ stepId: step.stepId, kind: 'container', result });
              if (command.kind === 'create') prior.set(step.stepId, { kind: 'container', itemId: result.container.itemId });
            } else {
              const result = memberships.executeInTransaction(command, membershipTransaction, group);
              if (result.status !== 'saved')
                reject(step.stepId, result.status === 'replayed' ? 'Grouped replay is unavailable' : 'Membership step failed; no steps committed', result.status);
              results.push({ stepId: step.stepId, kind: 'membership', result });
            }
          }
          return { status: 'saved', groupId, steps: results };
        });
      } catch (error) {
        if (error instanceof GroupAbort) return error.response;
        throw error;
      }
    },
  };
}
