import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The installer reads `session` from Electron only when it installs into one.
vi.mock('electron', () => ({ session: {} }));

/** The package the stand-in store serves, and the addresses asked for. */
let served: Buffer = Buffer.alloc(0);
const asked: string[] = [];
// The installer keeps the `fetch` it finds as it loads.
vi.stubGlobal('fetch', async (url: string | URL) => {
  asked.push(String(url));
  return new Response(new Uint8Array(served));
});

const { downloadExtension } = await import('electron-chrome-web-store');

/*
 * Extensions from the Chrome Web Store arrive as CRX files: a signed header,
 * then a zip. They are untrusted downloads, so these tests hand the store's
 * own installer (with Ariadne's patch and adm-zip 0.6) crafted packages and
 * check what lands on disk.
 */

interface ZipEntry {
  name: string;
  data: Buffer;
  /** The uncompressed size the zip claims, if not the real one. */
  declaredSize?: number;
}

/** A zip of deflated entries, written by hand so names and sizes can lie. */
function zip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const packed = deflateRawSync(entry.data);
    const size = entry.declaredSize ?? entry.data.length;
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

/** A protobuf length-delimited field. */
function field(tag: number, bytes: Buffer): Buffer {
  return Buffer.concat([varint((tag << 3) | 2), varint(bytes.length), bytes]);
}

function varint(value: number): Buffer {
  const out: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    out.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  out.push(rest);
  return Buffer.from(out);
}

/** A CRX3 package around `contents`, and the extension id it declares. */
function crx(
  contents: Buffer,
  publicKey: Buffer = randomBytes(64),
): { id: string; bytes: Buffer } {
  const crxId = createHash('sha256').update(publicKey).digest().subarray(0, 16);
  const header = Buffer.concat([
    field(2, field(1, publicKey)),
    field(10000, field(1, crxId)),
  ]);
  const prefix = Buffer.alloc(12);
  prefix.write('Cr24', 0, 'utf8');
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  const id = [...crxId.toString('hex')]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join('');
  return { id, bytes: Buffer.concat([prefix, header, contents]) };
}

const manifest = (version: unknown) => ({
  name: 'manifest.json',
  data: Buffer.from(
    JSON.stringify({ name: 'Test', version, manifest_version: 3 }),
  ),
});

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ariadne-store-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Installs `entries` as if the store had served them. */
async function install(entries: ZipEntry[], publicKey?: Buffer) {
  const pkg = crx(zip(entries), publicKey);
  served = pkg.bytes;
  asked.length = 0;
  const extensions = join(root, 'extensions');
  const result = downloadExtension(pkg.id, extensions);
  return { id: pkg.id, extensions, result };
}

/** What the store folder holds for `id`, as paths under it. */
async function folders(extensions: string, id: string): Promise<string[]> {
  if (!existsSync(join(extensions, id))) return [];
  return readdir(join(extensions, id));
}

describe('installing an extension from the Chrome Web Store', () => {
  it('unpacks a well-formed package into its version folder', async () => {
    const { id, extensions, result } = await install([
      manifest('1.2.3'),
      { name: 'js/background.js', data: Buffer.from('console.log(1)') },
    ]);
    const folder = await result;
    expect(asked).toEqual([
      expect.stringMatching(
        /^https:\/\/clients2\.google\.com\/service\/update2\/crx\?/,
      ),
    ]);
    expect(folder).toBe(join(extensions, id, '1.2.3_0'));
    expect(await readFile(join(folder, 'js/background.js'), 'utf8')).toBe(
      'console.log(1)',
    );
    const written = JSON.parse(
      await readFile(join(folder, 'manifest.json'), 'utf8'),
    ) as { key?: string };
    expect(written.key).toEqual(expect.any(String));
  });

  it('writes nothing outside the extension’s folder', async () => {
    const { id, extensions, result } = await install([
      manifest('1.0'),
      { name: '../../escaped.txt', data: Buffer.from('out') },
      { name: '/absolute.txt', data: Buffer.from('out') },
    ]);
    const folder = await result;
    expect(existsSync(join(extensions, 'escaped.txt'))).toBe(false);
    expect(existsSync(join(root, 'escaped.txt'))).toBe(false);
    expect(existsSync(join(root, '..', 'escaped.txt'))).toBe(false);
    expect(existsSync('/absolute.txt')).toBe(false);
    // Whatever adm-zip kept, it kept inside the version folder.
    expect(await folders(extensions, id)).toEqual(['1.0_0']);
    expect(folder.startsWith(join(extensions, id))).toBe(true);
  });

  it('refuses a version that would name a folder elsewhere', async () => {
    for (const version of [
      '../../../evil',
      '1.2.3.4.5',
      '1.0 beta',
      '032.1',
      '65536',
      7,
    ]) {
      const { id, extensions, result } = await install([manifest(version)]);
      await expect(result).rejects.toThrow(/invalid manifest version/);
      expect(await folders(extensions, id)).toEqual([]);
    }
    expect(await readdir(root)).toEqual(['extensions']);
  });

  it('accepts every version Chrome does', async () => {
    for (const version of ['0', '65535.0.1', '2025.11.30.9']) {
      const { id, extensions, result } = await install([manifest(version)]);
      expect(await result).toBe(join(extensions, id, `${version}_0`));
    }
  });

  it('removes what it unpacked when the package has no version', async () => {
    const { id, extensions, result } = await install([
      { name: 'manifest.json', data: Buffer.from('{"name":"Test"}') },
    ]);
    await expect(result).rejects.toThrow(/missing manifest version/);
    expect(await folders(extensions, id)).toEqual([]);
  });

  it('removes what it unpacked when that version is already there', async () => {
    const key = randomBytes(64);
    const first = await install([manifest('1.0')], key);
    const folder = await first.result;
    await writeFile(join(folder, 'kept.txt'), 'x');
    const again = await install([manifest('1.0')], key);
    await expect(again.result).rejects.toThrow(/ENOTEMPTY|EEXIST|EPERM/);
    expect(await folders(first.extensions, first.id)).toEqual(['1.0_0']);
  });

  it('refuses a package with too many files, writing nothing', async () => {
    const entries = Array.from({ length: 20_001 }, (_, i) => ({
      name: `f/${i}`,
      data: Buffer.alloc(0),
    }));
    const { id, extensions, result } = await install([
      manifest('1.0'),
      ...entries,
    ]);
    await expect(result).rejects.toThrow(/too many files/);
    expect(await folders(extensions, id)).toEqual([]);
  });

  it('refuses a package whose files add up to more than 1 GB', async () => {
    const big = (name: string) => ({
      name,
      data: Buffer.alloc(1),
      declaredSize: 600 * 1024 * 1024,
    });
    const { id, extensions, result } = await install([
      manifest('1.0'),
      big('a.bin'),
      big('b.bin'),
    ]);
    await expect(result).rejects.toThrow(/too large/);
    expect(await folders(extensions, id)).toEqual([]);
  });

  it('refuses a single file over 256 MB', async () => {
    const { id, extensions, result } = await install([
      manifest('1.0'),
      {
        name: 'model.bin',
        data: Buffer.alloc(1),
        declaredSize: 257 * 1024 * 1024,
      },
    ]);
    await expect(result).rejects.toThrow(/file too large/);
    expect(await folders(extensions, id)).toEqual([]);
  });

  it('refuses a file that unpacks past the size it declares', async () => {
    const { id, extensions, result } = await install([
      manifest('1.0'),
      {
        name: 'bomb.bin',
        data: Buffer.alloc(4 * 1024 * 1024),
        declaredSize: 16,
      },
    ]);
    await expect(result).rejects.toThrow(/larger than 16 bytes/);
    expect(await folders(extensions, id)).toEqual([]);
  });
});
