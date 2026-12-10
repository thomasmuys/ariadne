import {
  FILE_PART_BYTES,
  MAX_FILE_BYTES,
  MAX_UPLOAD_BYTES,
} from '@ariadne/contracts';
import { afterEach, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

let host: RunningHost | undefined;
const token = createHostToken();

afterEach(async () => {
  await host?.close();
  host = undefined;
});

async function start() {
  host = await startHost({ token, databasePath: ':memory:', port: 0 });
  return connectClient(host.url, token);
}

type Client = Awaited<ReturnType<typeof start>>;

/** A whole stored file, read back part by part as main serves it. */
async function readAll(client: Client, id: string, size: number) {
  const parts: Buffer[] = [];
  for (let offset = 0; offset < size; offset += FILE_PART_BYTES) {
    const part = result<{ type: string; data: string }>(
      await client.call('files.read', { id, offset, length: FILE_PART_BYTES }),
    );
    parts.push(Buffer.from(part.data, 'base64'));
  }
  return Buffer.concat(parts);
}

it('stores the largest allowed image in one call and serves it back', async () => {
  const client = await start();
  const bytes = Buffer.alloc(MAX_FILE_BYTES, 7);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  const { id } = result<{ id: string }>(
    await client.call('files.upload', {
      type: 'image/png',
      data: bytes.toString('base64'),
    }),
  );
  expect((await readAll(client, id, bytes.length)).equals(bytes)).toBe(true);
  client.socket.close();
});

it('takes the largest file in parts, each one message', async () => {
  const client = await start();
  const bytes = Buffer.alloc(MAX_UPLOAD_BYTES, 3);
  Buffer.from('%PDF-1.7').copy(bytes);
  const { upload } = result<{ upload: string }>(
    await client.call('files.begin', { size: bytes.length }),
  );
  for (let offset = 0; offset < bytes.length; offset += FILE_PART_BYTES) {
    const part = bytes.subarray(offset, offset + FILE_PART_BYTES);
    expect(
      await client.call('files.append', {
        upload,
        offset,
        data: part.toString('base64'),
      }),
    ).toHaveProperty('result', null);
  }
  const stored = result<{ id: string; type: string; size: number }>(
    await client.call('files.finish', { upload }),
  );
  expect(stored).toMatchObject({
    type: 'application/pdf',
    size: MAX_UPLOAD_BYTES,
  });
  expect(result(await client.call('files.info', { id: stored.id }))).toEqual(
    stored,
  );
  expect((await readAll(client, stored.id, bytes.length)).equals(bytes)).toBe(
    true,
  );
  client.socket.close();
});

it("keeps each client's uploads to itself, until it cancels them", async () => {
  const client = await start();
  const other = await connectClient(host!.url, token);
  const { upload } = result<{ upload: string }>(
    await client.call('files.begin', { size: 1 }),
  );
  expect(
    await other.call('files.append', { upload, offset: 0, data: 'JQ==' }),
  ).toHaveProperty('error.message', 'Upload not found');
  expect(await client.call('files.cancel', { upload })).toHaveProperty(
    'result',
    null,
  );
  expect(
    await client.call('files.append', { upload, offset: 0, data: 'JQ==' }),
  ).toHaveProperty('error.message', 'Upload not found');
  client.socket.close();
  other.socket.close();
});
