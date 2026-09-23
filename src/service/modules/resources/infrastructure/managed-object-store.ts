import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeSync,
  type BigIntStats,
} from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseSha256Digest } from '../domain/identity.ts';
import type { Sha256Digest, StageId } from '../domain/identity.ts';
import type {
  ManagedObjects,
  ObjectCheck,
} from '../application/resource-ports.ts';
import type { ResourceReader } from '../application/resource-contract.ts';

const hashPattern = /^[a-f0-9]{64}$/;
const stagePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const chunkSize = 1024 * 1024;

export interface StagedObject {
  readonly sha256: Sha256Digest;
  readonly byteLength: number;
}

export class OccupiedStageError extends Error {
  constructor() {
    super('The import stage is already occupied');
  }
}

class UnsafeResourcePathError extends Error {
  constructor() {
    super('Resource path is unsafe');
  }
}

function isWithin(root: string, candidate: string): boolean {
  const difference = relative(root, candidate);
  return (
    difference === '' ||
    (!isAbsolute(difference) &&
      difference !== '..' &&
      !difference.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`))
  );
}

// Windows file IDs can exceed Number.MAX_SAFE_INTEGER; retain exact inode IDs.
function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function hasReliableIdentity(stat: BigIntStats): boolean {
  return stat.dev >= 0n && stat.ino > 0n;
}

function sameFileSnapshot(left: BigIntStats, right: BigIntStats): boolean {
  return (
    sameFile(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs
  );
}

/** Trusted worker root only. All child names are derived from validated IDs or hashes. */
export class ManagedObjectStore implements ManagedObjects {
  private readonly root: string;
  private readonly staging: string;
  private readonly objects: string;

  isAbsoluteSourcePath(sourcePath: string): boolean {
    return isAbsolute(sourcePath);
  }

  constructor(root: string) {
    if (!isAbsolute(root)) throw new Error('Resource root must be absolute');
    const lexicalRoot = resolve(root);
    if (lstatSync(lexicalRoot).isSymbolicLink())
      throw new Error('Resource root cannot be a link');
    this.root = realpathSync(lexicalRoot);
    if (!lstatSync(this.root).isDirectory())
      throw new Error('Resource root must be a directory');
    this.staging = this.ensureDirectory(join(this.root, 'staging'));
    this.objects = this.ensureDirectory(join(this.root, 'objects'));
  }

  private ensureDirectory(path: string): string {
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ))
        throw error;
      try {
        mkdirSync(path, { mode: 0o700 });
      } catch (createdByPeer) {
        if (!(
          createdByPeer instanceof Error &&
          'code' in createdByPeer &&
          createdByPeer.code === 'EEXIST'
        ))
          throw createdByPeer;
        // Concurrent publishers may create the same hash shard. Validate the
        // winner's directory below just as if it had existed on first check.
      }
      stat = lstatSync(path);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new UnsafeResourcePathError();
    const physical = realpathSync(path);
    if (!isWithin(this.root, physical)) throw new UnsafeResourcePathError();
    return physical;
  }

  private stagePath(stageId: StageId): string {
    if (stageId.length !== 36 || !stagePattern.test(stageId))
      throw new Error('Invalid stage ID');
    this.ensureDirectory(this.staging);
    return join(this.staging, `${stageId}.part`);
  }

  private objectPath(sha256: Sha256Digest, create: boolean): string {
    if (sha256.length !== 64 || !hashPattern.test(sha256))
      throw new Error('Invalid object hash');
    this.ensureDirectory(this.objects);
    const directory = join(this.objects, sha256.slice(0, 2));
    if (create) this.ensureDirectory(directory);
    else {
      try {
        lstatSync(directory);
        this.ensureDirectory(directory);
      } catch (error) {
        if (!(
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ))
          throw error;
      }
    }
    return join(directory, sha256);
  }

  private syncDirectory(path: string): void {
    let fd: number | undefined;
    try {
      fd = openSync(path, constants.O_RDONLY);
      fsyncSync(fd);
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? error.code : null;
      // Windows does not offer portable directory fsync through Node. File
      // contents are flushed, and the intent survives a lost directory entry.
      if (
        process.platform !== 'win32' ||
        !['EINVAL', 'EPERM', 'EACCES'].includes(String(code))
      )
        throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  /** Creates an exclusive same-volume stage. A failed copy is retained for diagnosis. */
  stage(sourcePath: string, stageId: StageId): StagedObject {
    if (!isAbsolute(sourcePath))
      throw new Error('Import source must be absolute');
    const sourceBefore = lstatSync(sourcePath, { bigint: true });
    if (
      !sourceBefore.isFile() ||
      sourceBefore.isSymbolicLink() ||
      !hasReliableIdentity(sourceBefore)
    )
      throw new Error('Import source must be a regular file');
    if (sourceBefore.size > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error('Import source is too large');
    const stagePath = this.stagePath(stageId);
    let source: number | undefined;
    let destination: number | undefined;
    try {
      source = openSync(sourcePath, constants.O_RDONLY);
      const opened = fstatSync(source, { bigint: true });
      if (!opened.isFile() || !sameFileSnapshot(sourceBefore, opened))
        throw new Error('Import source changed before reading');
      try {
        destination = openSync(
          stagePath,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
          0o600,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'EEXIST'
        )
          throw new OccupiedStageError();
        throw error;
      }
      const digest = createHash('sha256');
      const buffer = Buffer.allocUnsafe(chunkSize);
      let total = 0;
      for (
        let count = readSync(source, buffer, 0, buffer.length, null);
        count > 0;
        count = readSync(source, buffer, 0, buffer.length, null)
      ) {
        total += count;
        if (!Number.isSafeInteger(total))
          throw new Error('Import source is too large');
        digest.update(buffer.subarray(0, count));
        let offset = 0;
        while (offset < count)
          offset += writeSync(destination, buffer, offset, count - offset);
      }
      const sourceAfter = fstatSync(source, { bigint: true });
      if (
        BigInt(total) !== opened.size ||
        !sameFileSnapshot(opened, sourceAfter)
      )
        throw new Error('Import source changed while reading');
      const pathAfter = lstatSync(sourcePath, { bigint: true });
      if (!pathAfter.isFile() || !sameFileSnapshot(opened, pathAfter))
        throw new Error('Import source changed while reading');
      fsyncSync(destination);
      this.syncDirectory(this.staging);
      return {
        sha256: parseSha256Digest(digest.digest('hex')),
        byteLength: total,
      };
    } finally {
      if (destination !== undefined) closeSync(destination);
      if (source !== undefined) closeSync(source);
    }
  }

  private openFile(
    path: string,
    expectedHash: Sha256Digest,
    expectedSize: number,
    durable = false,
  ):
    | { readonly status: 'ready'; readonly reader: ResourceReader }
    | { readonly status: 'missing' | 'corrupt' } {
    if (
      !Number.isSafeInteger(expectedSize) ||
      expectedSize < 0 ||
      expectedHash.length !== 64 ||
      !hashPattern.test(expectedHash)
    )
      throw new Error('Invalid object reference');
    let stat;
    try {
      stat = lstatSync(path, { bigint: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return { status: 'missing' };
      throw error;
    }
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      !hasReliableIdentity(stat) ||
      stat.size !== BigInt(expectedSize)
    )
      return { status: 'corrupt' };
    if (!isWithin(this.root, realpathSync(path))) return { status: 'corrupt' };
    let fd: number;
    try {
      fd = openSync(
        path,
        (durable ? constants.O_RDWR : constants.O_RDONLY) |
          (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW),
      );
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        ['ENOENT', 'ELOOP'].includes(String(error.code))
      )
        return { status: 'corrupt' };
      throw error;
    }
    let retained = false;
    try {
      const opened = fstatSync(fd, { bigint: true });
      if (
        !opened.isFile() ||
        !sameFileSnapshot(stat, opened) ||
        opened.size !== BigInt(expectedSize)
      )
        return { status: 'corrupt' };
      const digest = createHash('sha256');
      const buffer = Buffer.allocUnsafe(chunkSize);
      let total = 0;
      for (
        let count = readSync(fd, buffer, 0, buffer.length, null);
        count > 0;
        count = readSync(fd, buffer, 0, buffer.length, null)
      ) {
        total += count;
        digest.update(buffer.subarray(0, count));
      }
      if (
        total !== expectedSize ||
        digest.digest('hex') !== expectedHash ||
        !sameFileSnapshot(opened, fstatSync(fd, { bigint: true }))
      )
        return { status: 'corrupt' };
      if (durable) fsyncSync(fd);
      let offset = 0;
      let closed = false;
      const reader: ResourceReader = {
        read(maxBytes) {
          if (closed) throw new Error('Resource reader is closed');
          if (
            !Number.isSafeInteger(maxBytes) ||
            maxBytes < 1 ||
            maxBytes > chunkSize
          )
            throw new Error(
              'Resource read size must be between 1 and 1048576 bytes',
            );
          const before = fstatSync(fd, { bigint: true });
          if (!before.isFile() || !sameFileSnapshot(opened, before))
            throw new Error('Managed resource changed while open');
          if (offset === expectedSize) return null;
          const chunk = Buffer.allocUnsafe(
            Math.min(maxBytes, expectedSize - offset),
          );
          const count = readSync(fd, chunk, 0, chunk.length, offset);
          const after = fstatSync(fd, { bigint: true });
          if (count !== chunk.length || !sameFileSnapshot(before, after))
            throw new Error('Managed resource changed while reading');
          offset += count;
          return chunk;
        },
        close() {
          if (closed) return;
          closed = true;
          closeSync(fd);
        },
      };
      retained = true;
      return { status: 'ready', reader };
    } finally {
      if (!retained) closeSync(fd);
    }
  }

  private verifyFile(
    path: string,
    expectedHash: Sha256Digest,
    expectedSize: number,
    durable = false,
  ): ObjectCheck {
    const opened = this.openFile(path, expectedHash, expectedSize, durable);
    if (opened.status === 'ready') opened.reader.close();
    return opened.status;
  }

  verifyStage(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): ObjectCheck {
    try {
      return this.verifyFile(this.stagePath(stageId), sha256, byteLength);
    } catch (error) {
      if (error instanceof UnsafeResourcePathError) return 'corrupt';
      throw error;
    }
  }

  verify(sha256: Sha256Digest, byteLength: number): ObjectCheck {
    try {
      return this.verifyFile(
        this.objectPath(sha256, false),
        sha256,
        byteLength,
      );
    } catch (error) {
      if (error instanceof UnsafeResourcePathError) return 'corrupt';
      throw error;
    }
  }

  verifyDurable(sha256: Sha256Digest, byteLength: number): ObjectCheck {
    try {
      return this.verifyFile(
        this.objectPath(sha256, false),
        sha256,
        byteLength,
        true,
      );
    } catch (error) {
      if (error instanceof UnsafeResourcePathError) return 'corrupt';
      throw error;
    }
  }

  /** Remove verified stages; preserve corrupt orphan bytes proven distinct. */
  retirePublishedStage(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): void {
    const finalPath = this.objectPath(sha256, false);
    if (this.verifyFile(finalPath, sha256, byteLength) !== 'ready')
      throw new Error('Published original is missing or corrupt');
    const stagePath = this.stagePath(stageId);
    let stageBefore;
    try {
      stageBefore = lstatSync(stagePath, { bigint: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return;
      throw error;
    }
    const finalBefore = lstatSync(finalPath, { bigint: true });
    if (
      !stageBefore.isFile() ||
      stageBefore.isSymbolicLink() ||
      !finalBefore.isFile() ||
      finalBefore.isSymbolicLink() ||
      !hasReliableIdentity(stageBefore) ||
      !hasReliableIdentity(finalBefore) ||
      !isWithin(this.root, realpathSync(stagePath)) ||
      !isWithin(this.root, realpathSync(finalPath))
    )
      throw new UnsafeResourcePathError();
    let stageFd: number | undefined;
    let finalFd: number | undefined;
    let aliasesFinal: boolean;
    let matchesFinal = false;
    try {
      const flags =
        constants.O_RDONLY |
        (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW);
      try {
        stageFd = openSync(stagePath, flags);
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        )
          return;
        throw error;
      }
      finalFd = openSync(finalPath, flags);
      const stageOpened = fstatSync(stageFd, { bigint: true });
      const finalOpened = fstatSync(finalFd, { bigint: true });
      if (
        !stageOpened.isFile() ||
        !finalOpened.isFile() ||
        !sameFileSnapshot(stageBefore, stageOpened) ||
        !sameFileSnapshot(finalBefore, finalOpened) ||
        finalOpened.size !== BigInt(byteLength)
      )
        throw new UnsafeResourcePathError();
      aliasesFinal = sameFile(stageOpened, finalOpened);
      if (!aliasesFinal && stageOpened.size === BigInt(byteLength)) {
        const digest = createHash('sha256');
        const buffer = Buffer.allocUnsafe(chunkSize);
        let total = 0;
        for (
          let count = readSync(stageFd, buffer, 0, buffer.length, null);
          count > 0;
          count = readSync(stageFd, buffer, 0, buffer.length, null)
        ) {
          total += count;
          digest.update(buffer.subarray(0, count));
        }
        matchesFinal = total === byteLength && digest.digest('hex') === sha256;
        if (
          !sameFileSnapshot(stageOpened, fstatSync(stageFd, { bigint: true }))
        )
          throw new UnsafeResourcePathError();
      }
      if (!sameFileSnapshot(finalOpened, fstatSync(finalFd, { bigint: true })))
        throw new UnsafeResourcePathError();
    } finally {
      if (finalFd !== undefined) closeSync(finalFd);
      if (stageFd !== undefined) closeSync(stageFd);
    }
    let stageAfter;
    try {
      stageAfter = lstatSync(stagePath, { bigint: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return;
      throw error;
    }
    const finalAfter = lstatSync(finalPath, { bigint: true });
    if (
      !stageAfter.isFile() ||
      stageAfter.isSymbolicLink() ||
      !finalAfter.isFile() ||
      finalAfter.isSymbolicLink() ||
      !isWithin(this.root, realpathSync(stagePath)) ||
      !isWithin(this.root, realpathSync(finalPath)) ||
      !sameFileSnapshot(stageBefore, stageAfter) ||
      !sameFileSnapshot(finalBefore, finalAfter)
    )
      throw new UnsafeResourcePathError();
    if (aliasesFinal || matchesFinal) {
      unlinkSync(stagePath);
      this.syncDirectory(this.staging);
    }
  }

  open(
    sha256: Sha256Digest,
    byteLength: number,
  ):
    | { readonly status: 'ready'; readonly reader: ResourceReader }
    | { readonly status: 'missing' | 'corrupt' } {
    try {
      return this.openFile(this.objectPath(sha256, false), sha256, byteLength);
    } catch (error) {
      if (error instanceof UnsafeResourcePathError)
        return { status: 'corrupt' };
      throw error;
    }
  }

  /** Hard-link publication is atomic and cannot replace an existing digest path. */
  publish(
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): 'published' | 'deduplicated' {
    if (this.verifyStage(stageId, sha256, byteLength) !== 'ready')
      throw new Error('Staged object is missing or corrupt');
    const destination = this.objectPath(sha256, true);
    try {
      linkSync(this.stagePath(stageId), destination);
      this.syncDirectory(join(this.objects, sha256.slice(0, 2)));
      return 'published';
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ))
        throw error;
      if (this.verify(sha256, byteLength) !== 'ready')
        throw new Error('Existing managed object is corrupt', { cause: error });
      return 'deduplicated';
    }
  }
}
