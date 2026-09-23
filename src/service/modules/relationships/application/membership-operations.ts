import { membershipCommandSchema } from '../../../../contracts/index.ts';
import type {
  MembershipCommand,
  MembershipEntry,
  MembershipView,
  MembershipWrite,
} from '../../../../contracts/index.ts';
import type { Authorship } from '../../../attribution.ts';

export interface MembershipTransaction {
  receipt(
    actor: string,
    key: string,
  ):
    | {
        fingerprint: string;
        result: Extract<MembershipWrite, { status: 'saved' }>;
      }
    | undefined;
  current(containerId: string, memberId: string): MembershipView;
  revision(
    containerId: string,
    memberId: string,
    revision: number,
  ): MembershipView | null;
  endpointsExist(containerId: string, memberId: string): boolean;
  commit(
    membership: MembershipView,
    actor: string,
    changeSetId: string,
    occurredAt: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
  ): Extract<MembershipWrite, { status: 'saved' }>;
}
export interface MembershipPersistence {
  read(containerId: string, memberId: string): MembershipView;
  list(containerId: string): readonly MembershipEntry[];
  write<T>(action: (transaction: MembershipTransaction) => T): T;
}
export interface MembershipAuthority {
  readonly actor: string;
  readonly authorship: Authorship;
  authorize(command: MembershipCommand): void;
  now(): string;
  uuid(): string;
  fingerprint(value: string): string;
}
export function createMembershipOperations(
  persistence: MembershipPersistence,
  authority: MembershipAuthority,
) {
  return {
    read(containerId: string, memberId: string): MembershipView {
      return persistence.read(containerId, memberId);
    },
    list(containerId: string): readonly MembershipEntry[] {
      return persistence.list(containerId);
    },
    execute(input: unknown): MembershipWrite {
      const admitted = membershipCommandSchema.safeParse(input);
      if (
        !admitted.success ||
        admitted.data.containerId === admitted.data.memberId
      )
        return { status: 'invalid', reason: 'Invalid membership command' };
      const command = admitted.data;
      const fingerprint = authority.fingerprint(JSON.stringify(command));
      try {
        return persistence.write((transaction) => {
          authority.authorize(command);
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
                    'This retry key belongs to a different membership command',
                };
          if (
            !transaction.endpointsExist(command.containerId, command.memberId)
          )
            return {
              status: 'missing',
              reason: 'The container or item is unavailable',
            };
          const current = transaction.current(
            command.containerId,
            command.memberId,
          );
          if (current.revision !== command.expectedRevision)
            return {
              status: 'conflict',
              base: transaction.revision(
                command.containerId,
                command.memberId,
                command.expectedRevision,
              ),
              current,
            };
          const attached = command.kind === 'add';
          if (current.attached === attached)
            return {
              status: 'invalid',
              reason: attached
                ? 'Item is already in this container'
                : 'Item is not in this container',
            };
          return transaction.commit(
            {
              containerId: command.containerId,
              memberId: command.memberId,
              revision: current.revision + 1,
              attached,
            },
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
