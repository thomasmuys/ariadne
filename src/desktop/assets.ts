import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assetKey, contentSecurityPolicy } from './security.ts';

interface Asset {
  readonly body: Uint8Array<ArrayBuffer>;
  readonly type: string;
}
export type ApplicationAssets = ReadonlyMap<string, Asset>;
const mediaTypes: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  woff2: 'font/woff2',
};

export async function readApplicationAssets(
  root: string,
): Promise<ApplicationAssets> {
  const assets = new Map<string, Asset>();
  for (const directory of ['', 'assets']) {
    const entries = await readdir(join(root, directory), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (!directory && entry.name === 'assets' && entry.isDirectory())
        continue;
      const key = `/${directory ? `${directory}/` : ''}${entry.name}`;
      const type = mediaTypes[entry.name.split('.').at(-1) ?? ''];
      if (
        !entry.isFile() ||
        assetKey(`ariadne://app${key}`, 'GET') !== key ||
        !type
      ) {
        throw new Error('Unexpected application asset');
      }
      assets.set(key, {
        body: Uint8Array.from(
          await readFile(join(root, directory, entry.name)),
        ),
        type,
      });
    }
  }
  if (!assets.has('/index.html')) throw new Error('Missing application entry');
  const entry = assets.get('/index.html');
  if (!entry) throw new Error('Missing application entry');
  const html = new TextDecoder().decode(entry.body);
  // Vite's generated entry uses quoted relative references. Fail startup when a
  // partial copy omitted a script/style/image, instead of displaying a blank page.
  for (const reference of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const target = reference[1];
    if (!target?.startsWith('./assets/') || !assets.has(target.slice(1))) {
      throw new Error('Missing application dependency');
    }
  }
  return assets;
}

export function respondWithAsset(
  assets: ApplicationAssets,
  url: string,
  method: string,
): Response {
  const key = assetKey(url, method);
  const asset = key ? assets.get(key) : undefined;
  return new Response(asset?.body ?? 'Application asset unavailable', {
    status: asset ? 200 : 404,
    headers: {
      'Content-Type': asset?.type ?? 'text/plain; charset=utf-8',
      'Content-Security-Policy': contentSecurityPolicy,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
