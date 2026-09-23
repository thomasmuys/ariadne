import { containerCommandSchema } from '../../../../contracts/index.ts';
import type {
  ContainerCommand,
  ContainerRead,
  ContainerView,
  ContainerWrite,
} from '../../../../contracts/index.ts';

export interface ContainerTransaction {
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
  ): Extract<ContainerWrite, { status: 'saved' }>;
}
export interface ContainerPersistence {
  read(id: string): ContainerRead;
  list(): readonly ContainerView[];
  write<T>(action: (transaction: ContainerTransaction) => T): T;
}
export interface ContainerAuthority {
  readonly actor: string;
  authorizeCreate(command: ContainerCommand): void;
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
          authority.authorizeCreate(command);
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
