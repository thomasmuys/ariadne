import type { ResourceId, Sha256Digest, StageId } from '../domain/identity.ts';
import type {
  ResourceImported,
  ResourceNotification,
  ResourceRead,
  ResourceReader,
} from './resource-contract.ts';
import type { StoredAuthorship } from '../../../attribution.ts';

/** Durable intent enables same-key retry after a process interruption. */
export interface ResourceImportIntent {
  readonly id: ResourceId;
  readonly stageId: StageId;
  readonly actor: string;
  readonly authorship: StoredAuthorship;
  readonly idempotencyKey: string;
  readonly fingerprint: string;
  readonly originalName: string;
  readonly mediaType: string;
  readonly createdAt: string;
  readonly sha256: Sha256Digest | null;
  readonly byteLength: number | null;
}

export type NewResourceImportIntent = Omit<
  ResourceImportIntent,
  'sha256' | 'byteLength'
>;

export interface ResourceReceipt {
  readonly fingerprint: string;
  readonly result: ResourceImported;
}

/** Every method runs inside the ResourcePersistence.write transaction. */
export interface ResourceTransaction {
  receipt(actor: string, idempotencyKey: string): ResourceReceipt | undefined;
  intent(
    actor: string,
    idempotencyKey: string,
  ): ResourceImportIntent | undefined;
  createIntent(intent: NewResourceImportIntent): void;
  /** Only an unbound intent can move to a new stage. Never overwrite the old stage. */
  renewStage(actor: string, idempotencyKey: string, stageId: StageId): void;
  /** First binding wins. A retry cannot replace this digest or byte length. */
  bindObject(
    actor: string,
    idempotencyKey: string,
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): void;
  /** Commit metadata, receipt and notification atomically after publish; remove intent. */
  finish(
    actor: string,
    idempotencyKey: string,
    changeSetId: string,
    now: string,
  ): ResourceImported;
}

/** Storage port, not an authorization boundary or renderer API. */
export interface ResourcePersistence {
  read(id: ResourceId): ResourceRead;
  notifications(after: number): readonly ResourceNotification[];
  write<T>(action: (transaction: ResourceTransaction) => T): T;
}

export type ObjectCheck = 'ready' | 'missing' | 'corrupt';

/** Filesystem work is staged outside SQLite and recoverable after interruption. */
export interface ManagedObjects {
  /** Platform path check before a durable import intent is created. */
  isAbsoluteSourcePath(sourcePath: string): boolean;
  /** Create a new stage only; an existing stage must never be overwritten. */
  stage(
    sourcePath: string,
    stageId: StageId,
  ): { readonly sha256: Sha256Digest; readonly byteLength: number };
  verifyStage(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): ObjectCheck;
  /** Publish the verified stage; never replace an existing final object. */
  publish(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): 'published' | 'deduplicated';
  /** Retire only a stage verified against the published original's hash/size. */
  retirePublishedStage(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): void;
  verify(sha256: Sha256Digest, byteLength: number): ObjectCheck;
  /** Reverify and flush the final original before accepting its metadata. */
  verifyDurable(sha256: Sha256Digest, byteLength: number): ObjectCheck;
  /** Verify hash, size and path on the same file handle returned for reading. */
  open(
    sha256: Sha256Digest,
    byteLength: number,
  ):
    | { readonly status: 'ready'; readonly reader: ResourceReader }
    | { readonly status: 'missing' | 'corrupt' };
}
