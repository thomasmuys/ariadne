import { allocateResourceId, allocateStageId } from '../domain/identity.ts';
import {
  importManagedCommandSchema,
  resourceIdSchema,
  resourceSequenceSchema,
  resourceReadSchema,
  resourceNotificationsSchema,
} from './resource-contract.ts';
import {
  AuthorizationDeniedError,
  validationIssues,
} from '../../../../contracts/index.ts';
import type {
  ResourceRead,
  ResourceOpen,
  ResourceResolution,
  ResourceWrite,
} from './resource-contract.ts';
import type {
  ManagedObjects,
  ResourceImportIntent,
  ResourcePersistence,
} from './resource-ports.ts';
import type { Authorship } from '../../../attribution.ts';

export interface ResourceAuthority {
  readonly actor: string;
  readonly authorship: Authorship;
  authorizeImport?(): void;
  now(): string;
  uuid(): string;
  fingerprint(value: string): string;
}

type Admission =
  | { readonly status: 'replay'; readonly result: ResourceWrite }
  | { readonly status: 'invalid'; readonly result: ResourceWrite }
  | { readonly status: 'intent'; readonly intent: ResourceImportIntent };

function retryable(reason: string): ResourceWrite {
  return { status: 'retryable', reason };
}

/** Coordinates durable intent, immutable bytes, then the accepted SQLite write. */
export function createResourceOperations(
  persistence: ResourcePersistence,
  objects: ManagedObjects,
  authority: ResourceAuthority,
) {
  const read = (id: unknown): ResourceRead => {
    const parsed = resourceIdSchema.safeParse(id);
    if (!parsed.success)
      return {
        status: 'invalid',
        reason: 'Invalid resource ID',
        fieldErrors: validationIssues(parsed.error).map((issue) => ({
          ...issue,
          path: 'resourceId',
        })),
      };
    try {
      return resourceReadSchema.parse(persistence.read(parsed.data));
    } catch {
      return {
        status: 'retryable',
        reason: 'Resource metadata could not be read. Retry opening it.',
      };
    }
  };
  return {
    read,
    resolve(id: unknown): ResourceResolution {
      const metadata = read(id);
      if (metadata.status === 'missing') return { status: 'missing-resource' };
      if (metadata.status === 'invalid') return metadata;
      if (metadata.status !== 'ready')
        return {
          status: 'retryable',
          reason:
            metadata.status === 'retryable'
              ? metadata.reason
              : 'Resource metadata is unsupported',
        };
      try {
        const state = objects.verify(
          metadata.resource.sha256,
          metadata.resource.byteLength,
        );
        return state === 'ready'
          ? metadata
          : {
              status: state === 'missing' ? 'missing-object' : 'corrupt-object',
              resource: metadata.resource,
            };
      } catch {
        return {
          status: 'retryable',
          reason:
            'The managed resource could not be checked. Retry opening it.',
        };
      }
    },
    open(id: unknown): ResourceOpen {
      const metadata = read(id);
      if (metadata.status === 'missing') return { status: 'missing-resource' };
      if (metadata.status === 'invalid') return metadata;
      if (metadata.status !== 'ready')
        return {
          status: 'retryable',
          reason:
            metadata.status === 'retryable'
              ? metadata.reason
              : 'Resource metadata is unsupported',
        };
      try {
        const opened = objects.open(
          metadata.resource.sha256,
          metadata.resource.byteLength,
        );
        return opened.status === 'ready'
          ? {
              status: 'ready',
              resource: metadata.resource,
              reader: opened.reader,
            }
          : {
              status:
                opened.status === 'missing'
                  ? 'missing-object'
                  : 'corrupt-object',
              resource: metadata.resource,
            };
      } catch {
        return {
          status: 'retryable',
          reason: 'The managed resource could not be opened. Retry opening it.',
        };
      }
    },
    notifications(after: unknown) {
      const sequence = resourceSequenceSchema.parse(after);
      return resourceNotificationsSchema.parse(
        persistence.notifications(sequence),
      );
    },
    importManaged(input: unknown): ResourceWrite {
      const parsed = importManagedCommandSchema.safeParse(input);
      if (!parsed.success)
        return {
          status: 'invalid',
          reason: 'Invalid resource import command',
          fieldErrors: validationIssues(parsed.error).map((issue, index) =>
            parsed.error.issues[index]?.code === 'custom'
              ? {
                  ...issue,
                  code: 'format' as const,
                  message: 'This field has an invalid format.',
                }
              : issue,
          ),
        };
      const command = parsed.data;
      if (!objects.isAbsoluteSourcePath(command.sourcePath))
        return {
          status: 'invalid',
          reason: 'Import source path must be absolute',
          fieldErrors: [
            {
              code: 'format',
              path: 'sourcePath',
              message: 'This field has an invalid format.',
            },
          ],
        };
      // Revision zero is the only admitted import revision. Keep the pre-#30
      // command identity so pending intents and receipts survive the upgrade.
      const fingerprint = authority.fingerprint(
        JSON.stringify({
          kind: command.kind,
          sourcePath: command.sourcePath,
          originalName: command.originalName,
          mediaType: command.mediaType,
          idempotencyKey: command.idempotencyKey,
        }),
      );
      let admission: Admission;
      try {
        admission = persistence.write((transaction): Admission => {
          authority.authorizeImport?.();
          const receipt = transaction.receipt(
            authority.actor,
            command.idempotencyKey,
          );
          if (receipt)
            return receipt.fingerprint === fingerprint
              ? {
                  status: 'replay',
                  result: { ...receipt.result, status: 'replayed' },
                }
              : {
                  status: 'invalid',
                  result: {
                    status: 'invalid',
                    reason:
                      'This retry key belongs to a different resource import',
                  },
                };
          const previous = transaction.intent(
            authority.actor,
            command.idempotencyKey,
          );
          if (
            previous?.fingerprint !== undefined &&
            previous.fingerprint !== fingerprint
          )
            return {
              status: 'invalid',
              result: {
                status: 'invalid',
                reason: 'This retry key belongs to a different resource import',
              },
            };
          if (previous) {
            if (previous.sha256 !== null)
              return { status: 'intent', intent: previous };
            const stageId = allocateStageId(() => authority.uuid());
            transaction.renewStage(
              authority.actor,
              command.idempotencyKey,
              stageId,
            );
            return { status: 'intent', intent: { ...previous, stageId } };
          }
          const intent = {
            id: allocateResourceId(() => authority.uuid()),
            stageId: allocateStageId(() => authority.uuid()),
            actor: authority.actor,
            authorship: authority.authorship,
            idempotencyKey: command.idempotencyKey,
            fingerprint,
            originalName: command.originalName,
            mediaType: command.mediaType,
            createdAt: authority.now(),
            sha256: null,
            byteLength: null,
          } as const;
          transaction.createIntent(intent);
          return { status: 'intent', intent };
        });
      } catch (error) {
        if (error instanceof AuthorizationDeniedError) throw error;
        return retryable(
          'The resource import could not begin. Retry with the same key.',
        );
      }
      if (admission.status !== 'intent') return admission.result;
      let intent = admission.intent;
      if (intent.sha256 === null || intent.byteLength === null) {
        let staged;
        try {
          staged = objects.stage(command.sourcePath, intent.stageId);
        } catch {
          return retryable(
            'The import source is missing, changed, or unavailable. Restore it and retry with the same key.',
          );
        }
        try {
          persistence.write((transaction) => {
            authority.authorizeImport?.();
            transaction.bindObject(
              authority.actor,
              command.idempotencyKey,
              intent.stageId,
              staged.sha256,
              staged.byteLength,
            );
          });
          intent = {
            ...intent,
            sha256: staged.sha256,
            byteLength: staged.byteLength,
          };
        } catch (error) {
          if (error instanceof AuthorizationDeniedError) throw error;
          return retryable(
            'The staged import could not be recorded. Retry with the same key.',
          );
        }
      }
      const sha256 = intent.sha256;
      const byteLength = intent.byteLength;
      if (sha256 === null || byteLength === null)
        return retryable(
          'The import intent is incomplete. Retry with the same key.',
        );
      try {
        const published = objects.verify(sha256, byteLength);
        if (published === 'corrupt')
          return retryable(
            'The existing managed object is corrupt. Repair it before retrying.',
          );
        if (published === 'missing') {
          if (
            objects.verifyStage(intent.stageId, sha256, byteLength) !== 'ready'
          )
            return retryable(
              'The staged object is unavailable. Retry after recovery.',
            );
          objects.publish(intent.stageId, sha256, byteLength);
        }
        // A published hard link briefly aliases its writable staging name.
        // Retire that alias on both first attempts and post-publish retries.
        objects.retirePublishedStage(intent.stageId, sha256, byteLength);
        if (objects.verifyDurable(sha256, byteLength) !== 'ready')
          return retryable(
            'The published object could not be verified and flushed. Retry after recovery.',
          );
      } catch {
        return retryable(
          'The managed object could not be safely finalized. Retry with the same key.',
        );
      }
      try {
        return persistence.write((transaction): ResourceWrite => {
          authority.authorizeImport?.();
          const receipt = transaction.receipt(
            authority.actor,
            command.idempotencyKey,
          );
          if (receipt)
            return receipt.fingerprint === fingerprint
              ? { ...receipt.result, status: 'replayed' }
              : {
                  status: 'invalid',
                  reason:
                    'This retry key belongs to a different resource import',
                };
          const current = transaction.intent(
            authority.actor,
            command.idempotencyKey,
          );
          if (
            !current ||
            current.fingerprint !== fingerprint ||
            current.sha256 !== sha256 ||
            current.byteLength !== byteLength
          )
            throw new Error('Resource intent changed before acceptance');
          return transaction.finish(
            authority.actor,
            command.idempotencyKey,
            authority.uuid(),
            authority.now(),
          );
        });
      } catch (error) {
        if (error instanceof AuthorizationDeniedError) throw error;
        return retryable(
          'The resource was not accepted. Retry with the same key.',
        );
      }
    },
  };
}
