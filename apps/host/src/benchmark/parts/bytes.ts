import { crc32, deflateSync } from 'node:zlib';

/** One PNG chunk: length, type, data and its checksum. */
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, sum]);
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SIDE = 16;

/**
 * A small PNG with a colour of its own for every `index`, so each stored
 * image is a file of its own (the store keeps one copy of equal bytes).
 */
export function pngFor(index: number): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIDE, 0);
  header.writeUInt32BE(SIDE, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  const rgb = [index & 0xff, (index >> 8) & 0xff, (index >> 16) & 0xff];
  const row = Buffer.alloc(1 + SIDE * 3);
  for (let x = 0; x < SIDE; x++) row.set(rgb, 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: SIDE }, () => row));
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * A PDF-looking file of about `bytes`, different for every `index`. Only
 * its first bytes decide its type; the rest is filler nobody reads.
 */
export function documentFor(index: number, bytes: number): Uint8Array {
  const head = Buffer.from(`%PDF-1.4\n% benchmark file ${index}\n`, 'latin1');
  const file = Buffer.alloc(Math.max(bytes, head.length), 0x20);
  head.copy(file);
  return file;
}
