import { containerCommandSchema } from '../../../../contracts/index.ts';
import type {
  ContainerCommand,
  ContainerLifecycleView,
  ContainerRead,
  ContainerView,
  ContainerWrite,
} from '../../../../contracts/index.ts';
import type { Authorship } from '../../../attribution.ts';

export interface ContainerTransaction {
  current(id: string): ContainerLifecycleView | undefined;
  revision(id: string, revision: number): ContainerLifecycleView | null;
  receipt(
    actor: string,
    key: string,
  ):
    | {
        fingerprint: string;
        result: Extract<ContainerWrite, { status: 'saved' }>;
      }
    | undefined;
  create(
    container: ContainerView,
    actor: string,
    changeSetId: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
  ): Extract<ContainerWrite, { status: 'saved' }>;
  changeLifecycle(
    container: ContainerView,
    active: boolean,
    actor: string,
    changeSetId: string,
    occurredAt: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
  ): Extract<ContainerWrite, { status: 'saved' }>;
}
export interface ContainerPersistence {
  read(id: string): ContainerRead;
  list(): readonly ContainerView[];
  write<T>(action: (transaction: ContainerTransaction) => T): T;
}
export interface ContainerAuthority {
  readonly actor: string;
  readonly authorship: Authorship;
  authorizeCreate(command: ContainerCommand): void;
  authorizeWrite(id: string): void;
  now(): string;
  uuid(): string;
  fingerprint(value: string): string;
}
export function createContainerOperations(
  persistence: ContainerPersistence,
  authority: ContainerAuthority,
) {
  return {
    read(id: string): ContainerRead {
      return persistence.read(id);
    },
    list(): readonly ContainerView[] {
      return persistence.list();
    },
    execute(input: unknown): ContainerWrite {
      const admitted = containerCommandSchema.safeParse(input);
      if (!admitted.success)
        return { status: 'invalid', reason: 'Invalid container command' };
      const command = admitted.data;
      const fingerprint = authority.fingerprint(JSON.stringify(command));
      try {
        return persistence.write((transaction) => {
          if (command.kind === 'create') authority.authorizeCreate(command);
          else authority.authorizeWrite(command.itemId);
          const prior = transaction.receipt(
            authority.actor,
            command.idempotencyKey,
          );
          if (prior)
            return prior.fingerprint === fingerprint
              ? { ...prior.result, status: 'replayed' }
              : {
                  status: 'invalid',
                  reason:
                    'This retry key belongs to a different container command',
                };
          if (command.kind === 'create') {
            const container: ContainerView = {
              itemId: authority.uuid(),
              type: command.containerType,
              title: command.title,
              description: command.description,
              revision: 1,
              createdAt: authority.now(),
            };
            return transaction.create(
              container,
              authority.actor,
              authority.uuid(),
              command.idempotencyKey,
              fingerprint,
              authority.authorship,
            );
          }
          const current = transaction.current(command.itemId);
          if (!current || current.container.type !== 'project')
            return { status: 'missing', reason: 'Project unavailable' };
          if (current.container.revision !== command.expectedRevision)
            return {
              status: 'conflict',
              base: transaction.revision(
                command.itemId,
                command.expectedRevision,
              ),
              current,
              currentRevision: current.container.revision,
            };
          const active = command.kind === 'restore';
          if (current.active === active)
            return {
              status: 'invalid',
              reason: active
                ? 'Project is already active'
                : 'Project is already deleted',
            };
          return transaction.changeLifecycle(
            { ...current.container, revision: current.container.revision + 1 },
            active,
            authority.actor,
            authority.uuid(),
            authority.now(),
            command.idempotencyKey,
            fingerprint,
            authority.authorship,
          );
        });
      } catch (error) {
        if (
          error instanceof Error &&
          /database is locked|database is busy|write queue is full/i.test(
            error.message,
          )
        )
          return {
            status: 'retryable',
            reason: 'The workspace is busy. Retry with the same key.',
          };
        throw error;
      }
    },
  };
}
