import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

/**
 * Backups encrypted with a passphrase the user chooses (DECISIONS.md
 * 2026-12-10). A file is a header, the workspace encrypted with AES-256-GCM
 * as one stream, and GCM's tag:
 *
 * | Bytes | What                                                      |
 * | ----- | --------------------------------------------------------- |
 * | 15    | `ariadne-backup` and a newline: what the file is          |
 * | 1     | format version, 1                                         |
 * | 3     | scrypt's cost as log2 N, r and p                          |
 * | 16    | scrypt's salt, new for every file                         |
 * | 12    | GCM's nonce, new for every file                           |
 * | 16    | a check value, so a wrong passphrase is told apart at once |
 * | …     | the encrypted workspace                                   |
 * | 16    | GCM's tag over the header and the encrypted workspace     |
 *
 * scrypt derives 48 bytes from the passphrase and the salt: the first 32 are
 * the key, the last 16 the check value. The whole header is GCM's additional
 * data, so nobody can change the cost or the check without the tag failing.
 */

const MAGIC = Buffer.from('ariadne-backup\n', 'ascii');
const VERSION = 1;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const CHECK_BYTES = 16;
const KEY_BYTES = 32;
const TAG_BYTES = 16;
export const HEADER_BYTES =
  MAGIC.length + 1 + 3 + SALT_BYTES + NONCE_BYTES + CHECK_BYTES;

/** scrypt's cost: N = 2^logN, block size r and parallelism p. */
export interface ScryptCost {
  logN: number;
  r: number;
  p: number;
}

/** OWASP's choice for scrypt: about 128 MB and a few hundred milliseconds. */
export const DEFAULT_COST: ScryptCost = { logN: 17, r: 8, p: 1 };

/**
 * The most memory a file's own cost may ask scrypt for. The header is read
 * from a folder others can write to, so its cost is checked before use.
 */
const MAX_SCRYPT_MEMORY = 512 * 1024 * 1024;
/**
 * The most work (N·r·p) a file's cost may ask for: four times the default,
 * so a crafted header cannot keep the host busy for minutes.
 */
const MAX_SCRYPT_WORK = 2 ** 22;

/** The passphrase does not open this file. */
export class WrongPassphrase extends Error {
  constructor() {
    super('Wrong passphrase');
  }
}

/** The file is not an encrypted backup, or it was changed or cut short. */
export class DamagedBackup extends Error {}

/**
 * Encrypts `source` into `target` with `passphrase`. Only encrypted bytes
 * ever reach `target`, which may be in a shared folder.
 */
export async function encryptFile(
  source: string,
  target: string,
  passphrase: string,
  cost: ScryptCost = DEFAULT_COST,
): Promise<void> {
  const salt = randomBytes(SALT_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const { key, check } = await deriveKey(passphrase, salt, cost);
  const header = Buffer.concat([
    MAGIC,
    Buffer.from([VERSION, cost.logN, cost.r, cost.p]),
    salt,
    nonce,
    check,
  ]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(header);
  await pipeline(
    createReadStream(source),
    async function* (chunks: AsyncIterable<Buffer>) {
      yield header;
      for await (const chunk of chunks) yield cipher.update(chunk);
      yield cipher.final();
      yield cipher.getAuthTag();
    },
    createWriteStream(target, { mode: 0o600 }),
  );
}

/**
 * Decrypts `source` into `target`. Throws `WrongPassphrase` before writing
 * anything when the passphrase does not open it, and `DamagedBackup` when the
 * file is not one or was changed; `target` then holds unchecked bytes and
 * must be deleted.
 */
export async function decryptFile(
  source: string,
  target: string,
  passphrase: string,
): Promise<void> {
  const { header, tag, size } = await readEnds(source);
  const cost = readCost(header);
  const salt = header.subarray(MAGIC.length + 4, MAGIC.length + 4 + SALT_BYTES);
  const nonceAt = MAGIC.length + 4 + SALT_BYTES;
  const nonce = header.subarray(nonceAt, nonceAt + NONCE_BYTES);
  const stored = header.subarray(nonceAt + NONCE_BYTES);
  const { key, check } = await deriveKey(passphrase, salt, cost);
  if (!timingSafeEqual(check, stored)) throw new WrongPassphrase();
  const last = size - TAG_BYTES - 1;
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const output = createWriteStream(target, { mode: 0o600 });
  try {
    await pipeline(
      createReadStream(source, { start: HEADER_BYTES, end: last }),
      async function* (input: AsyncIterable<Buffer>) {
        for await (const chunk of input) yield decipher.update(chunk);
        yield decipher.final();
      },
      output,
    );
  } catch (error) {
    if (isAuthFailure(error)) throw new DamagedBackup('The tag does not match');
    throw error;
  }
}

/** The header and the tag at the end of `path`, and its size. */
async function readEnds(
  path: string,
): Promise<{ header: Buffer; tag: Buffer; size: number }> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    // A workspace is never empty: a file with no encrypted bytes was cut short.
    if (size <= HEADER_BYTES + TAG_BYTES)
      throw new DamagedBackup('Too short to be an encrypted backup');
    const header = Buffer.alloc(HEADER_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    await file.read(header, 0, HEADER_BYTES, 0);
    await file.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    return { header, tag, size };
  } finally {
    await file.close();
  }
}

/** Checks the header's start and returns the cost it names, within bounds. */
function readCost(header: Buffer): ScryptCost {
  if (!header.subarray(0, MAGIC.length).equals(MAGIC))
    throw new DamagedBackup('Not an encrypted backup');
  const version = header[MAGIC.length];
  if (version !== VERSION)
    throw new DamagedBackup(`Unknown format version ${String(version)}`);
  const [logN = 0, r = 0, p = 0] = header.subarray(
    MAGIC.length + 1,
    MAGIC.length + 4,
  );
  const cost = { logN, r, p };
  if (
    logN < 10 ||
    logN > 22 ||
    r < 1 ||
    p < 1 ||
    p > 4 ||
    2 ** logN * r * p > MAX_SCRYPT_WORK ||
    memoryFor(cost) > MAX_SCRYPT_MEMORY
  )
    throw new DamagedBackup('Unreasonable key derivation cost');
  return cost;
}

/** The memory scrypt needs for `cost`, in bytes. */
function memoryFor({ logN, r, p }: ScryptCost): number {
  return 128 * r * (2 ** logN + p + 2);
}

function deriveKey(
  passphrase: string,
  salt: Buffer,
  cost: ScryptCost,
): Promise<{ key: Buffer; check: Buffer }> {
  return new Promise((resolve, reject) => {
    scrypt(
      // The same passphrase typed on another system may arrive composed
      // differently (é as one character or two).
      passphrase.normalize('NFC'),
      salt,
      KEY_BYTES + CHECK_BYTES,
      {
        N: 2 ** cost.logN,
        r: cost.r,
        p: cost.p,
        maxmem: memoryFor(cost) + 1024 * 1024,
      },
      (error, derived) => {
        if (error) reject(error);
        else
          resolve({
            key: derived.subarray(0, KEY_BYTES),
            check: derived.subarray(KEY_BYTES),
          });
      },
    );
  });
}

/** GCM's final check failed: the bytes or the tag were changed. */
function isAuthFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    /unable to authenticate data|unsupported state/i.test(error.message)
  );
}
