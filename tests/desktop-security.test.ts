import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { isShellInfo } from '../src/contracts/index.ts';
import {
  assetKey,
  isEntryDocument,
  validateShellRequest,
} from '../src/desktop/security.ts';
import {
  readApplicationAssets,
  respondWithAsset,
} from '../src/desktop/assets.ts';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

it('allows metadata only, with no extra response fields or arbitrary payloads', () => {
  expect(isShellInfo({ apiVersion: 1, platform: 'desktop' })).toBe(true);
  for (const value of [
    null,
    [],
    1,
    {},
    { apiVersion: 2, platform: 'desktop' },
    { apiVersion: 1, platform: 'desktop', path: 'private' },
  ])
    expect(isShellInfo(value)).toBe(false);
});

it('requires the exact live main frame, owner, trusted document and zero arguments', () => {
  const frame = { url: 'ariadne://app/index.html#/items/sample-01' };
  const owner = { mainFrame: frame };
  const event = { sender: owner, senderFrame: frame };
  expect(() => {
    validateShellRequest(event, owner, []);
  }).not.toThrow();
  for (const invalid of [
    { ...event, sender: { mainFrame: frame } },
    { ...event, senderFrame: null },
    { ...event, senderFrame: { url: frame.url } },
  ])
    expect(() => {
      validateShellRequest(invalid, owner, []);
    }).toThrow('Invalid shell-info request');
  for (const args of [[undefined], [null], [{}], ['file:///private']]) {
    expect(() => {
      validateShellRequest(event, owner, args);
    }).toThrow('Invalid shell-info request');
  }
  frame.url = 'https://untrusted.example/';
  expect(() => {
    validateShellRequest(event, owner, []);
  }).toThrow('Invalid shell-info request');
});

it.each([
  'file:///index.html',
  'https://app/index.html',
  'ariadne://evil/index.html',
  'ariadne://app:80/index.html',
  'ariadne://user@app/index.html',
  'ariadne://app/index.html?x=1',
  'ariadne://app/index.html/other',
  'ariadne://app/assets/../index.html',
  'ariadne://app/assets/%2e%2e/private',
  'ariadne://app/assets/..%2fprivate',
  'ariadne://app/assets/a%5cb',
  'ariadne://app/assets/file.js?x=1',
  'ariadne://app/assets/file.js#x',
  'ariadne://app/C:/private',
  'ariadne://app/assets/dir/file.js',
])('rejects non-canonical asset URL %s', (url) => {
  expect(assetKey(url, 'GET')).toBeNull();
  expect(isEntryDocument(url)).toBe(false);
});

it('restricts the protocol to known built assets and GET, with strict CSP even on errors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ariadne-assets-'));
  directories.push(directory);
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'index.html'), '<h1>Application</h1>');
  await writeFile(join(directory, 'assets', 'entry-abc.js'), 'export {};');
  const assets = await readApplicationAssets(directory);
  const response = respondWithAsset(assets, 'ariadne://app/index.html', 'GET');
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('<h1>Application</h1>');
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('content-security-policy')).toContain(
    "connect-src 'none'",
  );
  expect(response.headers.get('content-security-policy')).toContain(
    "frame-src 'none'",
  );
  for (const [url, method] of [
    ['ariadne://app/index.html', 'POST'],
    ['ariadne://app/index.html', 'HEAD'],
    ['ariadne://app/assets/missing.js', 'GET'],
    ['file:///private', 'GET'],
  ]) {
    const denied = respondWithAsset(assets, url ?? '', method ?? '');
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain('Application</h1>');
    expect(denied.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
  }
  // Assets are loaded once. A later unrelated file can never become a route.
  await writeFile(join(directory, 'assets', 'private.txt'), 'private');
  expect(
    respondWithAsset(assets, 'ariadne://app/assets/private.txt', 'GET').status,
  ).toBe(404);
  await expect(readApplicationAssets(directory)).rejects.toThrow(
    'Unexpected application asset',
  );
});

it('fails startup when the application entry is missing or output contains directories', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ariadne-assets-'));
  directories.push(directory);
  await mkdir(join(directory, 'assets'));
  await expect(readApplicationAssets(directory)).rejects.toThrow(
    'Missing application entry',
  );
  await mkdir(join(directory, 'assets', 'nested'));
  await expect(readApplicationAssets(directory)).rejects.toThrow(
    'Unexpected application asset',
  );
});

it('fails startup for a partially copied renderer dependency', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ariadne-assets-'));
  directories.push(directory);
  await mkdir(join(directory, 'assets'));
  await writeFile(
    join(directory, 'index.html'),
    '<script type="module" src="./assets/missing.js"></script>',
  );
  await expect(readApplicationAssets(directory)).rejects.toThrow(
    'Missing application dependency',
  );
});
