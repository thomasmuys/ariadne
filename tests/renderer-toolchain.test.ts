import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { afterEach, expect, it } from 'vitest';
import config from '../vite.config.ts';

function runBuild(output: string, root?: string): void {
  execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('../node_modules/vite/bin/vite.js', import.meta.url),
      ),
      'build',
      ...(root ? [root] : []),
      '--config',
      fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
      '--outDir',
      output,
    ],
    { encoding: 'utf8', timeout: 15000 },
  );
}

const directories: string[] = [];
function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'ariadne-vite-'));
  directories.push(directory);
  return directory;
}
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function localAsset(reference: string, from: string, root: string): string {
  // Resolve exactly as a relocated desktop document would, without a web origin.
  expect(reference).not.toMatch(/^(?:[a-z]+:|\/|\\)/i);
  const url = new URL(reference, pathToFileURL(from));
  expect(url.protocol).toBe('file:');
  const path = fileURLToPath(url);
  expect(path.startsWith(resolve(root) + sep)).toBe(true);
  expect(readFileSync(path).length).toBeGreaterThan(0);
  return path;
}

function htmlAssets(root: string): string[] {
  const htmlPath = join(root, 'index.html');
  const html = readFileSync(htmlPath, 'utf8');
  expect(html).not.toContain('/@vite/');
  expect(html).not.toContain('.ts"');
  const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(
    (match) => {
      const reference = match[1];
      if (!reference) throw new Error('Missing asset reference');
      return localAsset(reference, htmlPath, root);
    },
  );
  expect(references.some((path) => path.endsWith('.js'))).toBe(true);
  expect(references.some((path) => path.endsWith('.css'))).toBe(true);
  return references;
}

it('builds the real renderer reproducibly and relocates every HTML asset', () => {
  const directory = temporaryDirectory();
  const output = join(directory, 'build');
  runBuild(output);
  const relocated = join(directory, 'Installed app é', 'resources', 'renderer');
  cpSync(output, relocated, { recursive: true });
  const references = htmlAssets(relocated);
  expect(readFileSync(join(relocated, 'index.html'), 'utf8')).toContain(
    '<div id="app"></div>',
  );
  const filenames = readdirSync(join(output, 'assets')).sort();
  const first = filenames.map((name) =>
    readFileSync(join(output, 'assets', name)),
  );
  writeFileSync(join(output, 'obsolete.js'), 'stale output');
  runBuild(output);
  expect(readdirSync(output)).not.toContain('obsolete.js');
  expect(readdirSync(join(output, 'assets')).sort()).toEqual(filenames);
  // Native byte equality avoids traversing large bundles as generic objects.
  for (const [index, name] of filenames.entries()) {
    const previous = first[index];
    if (!previous) throw new Error('Missing first build asset');
    expect(
      readFileSync(join(output, 'assets', name)).equals(previous),
      name,
    ).toBe(true);
  }
  for (const path of references)
    expect(readFileSync(path).length).toBeGreaterThan(0);
  // Two sequential builds can each use their 15-second limit before relocation
  // and byte comparison; keep the per-build deadlines and give the whole proof room.
}, 35000);

it('keeps HTML, CSS, JavaScript assets and dynamic chunks relative after relocation', () => {
  const directory = temporaryDirectory();
  const root = join(directory, 'source');
  const output = join(directory, 'build');
  mkdirSync(root);
  // Larger than Vite's inline threshold, so URL rewrites cannot hide in data URLs.
  writeFileSync(
    join(root, 'sample.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg"><!--${'fixture'.repeat(900)}--><path d="M0 0h1v1"/></svg>`,
  );
  writeFileSync(
    join(root, 'index.html'),
    '<link rel="stylesheet" href="./style.css"><img src="./sample.svg"><script type="module" src="./main.ts"></script>',
  );
  writeFileSync(
    join(root, 'style.css'),
    'body { background-image: url("./sample.svg"); }',
  );
  writeFileSync(
    join(root, 'main.ts'),
    'document.body.dataset.asset = new URL("./sample.svg", import.meta.url).href; void import("./lazy.ts").then(module => { document.body.dataset.value = module.value; });',
  );
  writeFileSync(
    join(root, 'lazy.ts'),
    'export const value: string = "loaded locally";',
  );
  runBuild(output, root);
  const relocated = join(directory, 'Moved app é', 'renderer');
  cpSync(output, relocated, { recursive: true });
  const references = htmlAssets(relocated);
  const css = references.find((path) => path.endsWith('.css'));
  const js = references.find((path) => path.endsWith('.js'));
  if (!css || !js) throw new Error('Missing generated CSS or JS');
  const cssText = readFileSync(css, 'utf8');
  const cssUrl = /url\(["']?([^"')]+)["']?\)/.exec(cssText)?.[1];
  if (!cssUrl) throw new Error('Missing CSS URL');
  expect(localAsset(cssUrl, css, relocated)).toMatch(/\.svg$/);
  const jsText = readFileSync(js, 'utf8');
  const assetUrl = /new URL\("([^"]+\.svg)",import\.meta\.url\)/.exec(
    jsText,
  )?.[1];
  const chunkUrl = /import\("([^"]+\.js)"\)/.exec(jsText)?.[1];
  if (!assetUrl || !chunkUrl)
    throw new Error('Missing generated asset or dynamic chunk URL');
  expect(localAsset(assetUrl, js, relocated)).toMatch(/\.svg$/);
  expect(readFileSync(localAsset(chunkUrl, js, relocated), 'utf8')).toContain(
    'loaded locally',
  );
}, 20000);

it('serves the renderer and transformed TypeScript locally and rejects a port collision', async () => {
  const cacheDir = join(temporaryDirectory(), 'vite-cache');
  const server = await createServer({
    ...config,
    configFile: false,
    cacheDir,
    logLevel: 'silent',
    server: { ...config.server, port: 0 },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing development listener');
    expect(address.address).toBe('127.0.0.1');
    const origin = `http://127.0.0.1:${String(address.port)}`;
    const page = await fetch(origin, { signal: AbortSignal.timeout(5000) });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('/@vite/client');
    const entry = await fetch(`${origin}/index.ts`, {
      signal: AbortSignal.timeout(5000),
    });
    expect(entry.status).toBe(200);
    expect(await entry.text()).toContain('styles.css');
    const style = await fetch(`${origin}/styles.css`, {
      signal: AbortSignal.timeout(5000),
    });
    expect(style.status).toBe(200);
    // A cold React dependency crawl must finish before overlapping server
    // shutdown; cancelling that crawl can otherwise leave close() pending.
    await server.waitForRequestsIdle();
    const collision = await createServer({
      ...config,
      configFile: false,
      cacheDir,
      logLevel: 'silent',
      server: { ...config.server, port: address.port },
    });
    try {
      await expect(collision.listen()).rejects.toThrow('already in use');
    } finally {
      await collision.close();
    }
  } finally {
    await server.close();
  }
}, 20000);
