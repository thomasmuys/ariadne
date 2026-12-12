// Bundles the Electron main process, preload and renderer into out/.
// With --package, also bundles the host into out/host/ with its migrations and
// the native parts for this platform (better-sqlite3, sqlite-vec, the
// onnxruntime that runs the search model and node-pty), ready for
// electron-builder.
import { build } from 'esbuild';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildGuide } from './src/help/build-guide.ts';
import { DEFAULT_THEME, themeCss } from './src/theme-palette.ts';

const out = 'out';

/** The folder of package `name` as `require` sees it, whatever its exports. */
function packageRoot(require, name) {
  let dir = dirname(require.resolve(name));
  while (!existsSync(join(dir, 'package.json'))) dir = dirname(dir);
  return dir;
}
const packaging = process.argv.includes('--package');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const builds = [
  build({
    entryPoints: ['src/main.ts'],
    outfile: `${out}/main.js`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // Electron is provided at runtime; the host runs as its own process.
    external: ['electron', '@ariadne/host', 'bufferutil', 'utf-8-validate'],
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    },
  }),
  // Runs on its own from a copy of the app during an update (update-rollback.ts).
  build({
    entryPoints: ['src/rollback-watchdog.ts'],
    outfile: `${out}/rollback-watchdog.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
  }),
  // Parses the ad blocker's filter lists apart from main (ad-block-setup.ts).
  build({
    entryPoints: ['src/browser-tabs/ad-block-worker.ts'],
    outfile: `${out}/ad-block-worker.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
  }),
  build({
    entryPoints: ['src/preload.ts'],
    outfile: `${out}/preload.cjs`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/artifact-preload.ts'],
    outfile: `${out}/artifact-preload.cjs`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/web-tab-preload.ts'],
    outfile: `${out}/web-tab-preload.cjs`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/renderer/renderer.ts'],
    outfile: `${out}/renderer.js`,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    // Developers' views, such as the component gallery, stay out of the
    // packaged app (renderer/views.ts).
    define: { ARIADNE_DEV_BUILD: String(!packaging) },
  }),
  // The frame Mermaid draws diagrams in, loaded by a window only when a
  // page first shows one (renderer/diagrams/), so the app starts without
  // its megabytes.
  build({
    entryPoints: ['src/renderer/diagrams/diagram-frame.ts'],
    outfile: `${out}/diagram-frame.js`,
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    write: false,
  }).then(({ outputFiles }) => writeDiagramFrame(outputFiles[0].text)),
  // One sheet for the main window: index.css lists the others in cascade
  // order, and loading them through @import at run time would make tools
  // that read the page's CSS (axe) fetch each one.
  build({
    entryPoints: ['src/renderer/styles/index.css'],
    outfile: `${out}/styles.css`,
    bundle: true,
    target: 'chrome130',
  }),
  // Quick capture's sheet, with the task word chips it shares.
  build({
    entryPoints: ['src/renderer/capture.css'],
    outfile: `${out}/capture.css`,
    bundle: true,
    target: 'chrome130',
  }),
  build({
    entryPoints: ['src/renderer/capture-main.ts'],
    outfile: `${out}/capture.js`,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
  }),
];

/**
 * The host's price table (`usage/prices/snapshot.json`) as of now, for the
 * app to use until its host downloads a newer one: an esbuild plugin that
 * bundles it in place of the repository's copy. Without the network, the
 * repository's copy is bundled as it is.
 */
async function freshPriceSnapshot(hostRoot) {
  const prices = join(hostRoot, 'src/usage/prices/snapshot.ts');
  let text;
  try {
    // A file URL: Windows paths are not import specifiers.
    const { downloadSnapshot, snapshotText } = await import(
      pathToFileURL(prices).href
    );
    const snapshot = await downloadSnapshot(30_000);
    text = snapshotText(snapshot);
    console.log(
      `Bundling ${Object.keys(snapshot.models).length} model prices from ${snapshot.fetchedAt}.`,
    );
  } catch (error) {
    console.warn(
      `Bundling the repository's price table: no fresh one (${error.message}).`,
    );
    return undefined;
  }
  return {
    name: 'fresh-prices',
    setup(build) {
      build.onLoad(
        { filter: /[\\/]usage[\\/]prices[\\/]snapshot\.json$/ },
        () => ({
          contents: text,
          loader: 'json',
        }),
      );
    },
  };
}

if (packaging) {
  const require = createRequire(import.meta.url);
  const hostMain = require.resolve('@ariadne/host/main');
  const hostRoot = join(dirname(hostMain), '..');
  const hostRequire = createRequire(hostMain);
  // transformers.js loads sharp for images only; the host never uses images.
  // Bundled ES modules still `require` CommonJS packages.
  const requireBanner = {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  };
  const noSharp = `${out}/host-stubs/sharp.mjs`;
  mkdirSync(dirname(noSharp), { recursive: true });
  // It refuses to load without one, so the stub is a function that fails.
  writeFileSync(
    noSharp,
    "export default function sharp() { throw new Error('No image support'); }\n",
  );
  const freshPrices = await freshPriceSnapshot(hostRoot);
  builds.push(
    build({
      entryPoints: [hostMain],
      outfile: `${out}/host/main.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      // Native modules: shipped next to the bundle instead.
      external: [
        'better-sqlite3',
        // Loads its binary and, on Windows, a worker file from its own folder.
        'node-pty',
        'onnxruntime-node',
        // One copy, shared with onnxruntime-node, so their tensors match.
        'onnxruntime-common',
        'bufferutil',
        'utf-8-validate',
      ],
      alias: { sharp: `./${noSharp}` },
      banner: requireBanner,
      plugins: freshPrices ? [freshPrices] : [],
    }),
    // The folder index's worker thread, which the host starts from next to main.mjs.
    build({
      entryPoints: [join(hostRoot, 'src/folder-index/worker/entry.ts')],
      outfile: `${out}/host/folder-index-worker.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      external: ['better-sqlite3'],
      banner: requireBanner,
    }),
    // The thread that reads the tools' usage logs and databases, started
    // from next to main.mjs.
    build({
      entryPoints: [join(hostRoot, 'src/usage/outside/worker.ts')],
      outfile: `${out}/host/usage-logs-worker.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      external: ['better-sqlite3'],
      banner: requireBanner,
    }),
    // The thread that compacts a backup a restore swaps in, started from
    // next to main.mjs.
    build({
      entryPoints: [join(hostRoot, 'src/backups/compact-worker.ts')],
      outfile: `${out}/host/backup-compact-worker.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      external: ['better-sqlite3'],
      banner: requireBanner,
    }),
    // The thread that reads attached PDFs, started from next to main.mjs.
    build({
      entryPoints: [join(hostRoot, 'src/conversations/pdf-text/worker.ts')],
      outfile: `${out}/host/pdf-text-worker.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      banner: requireBanner,
    }),
  );
  cpSync(join(hostRoot, 'drizzle'), `${out}/host/drizzle`, { recursive: true });

  // better-sqlite3 uses Node-API, so the same binary works in Node and Electron.
  const sqliteRoot = dirname(
    createRequire(hostMain).resolve('better-sqlite3/package.json'),
  );
  const target = `${out}/host/node_modules/better-sqlite3`;
  cpSync(join(sqliteRoot, 'lib'), join(target, 'lib'), { recursive: true });
  copyFileSync(join(sqliteRoot, 'package.json'), join(target, 'package.json'));
  copyFileSync(join(sqliteRoot, 'LICENSE'), join(target, 'LICENSE'));
  const binary = `${process.platform}-${process.arch}.node`;
  mkdirSync(join(target, 'prebuilds'), { recursive: true });
  copyFileSync(
    join(sqliteRoot, 'prebuilds', binary),
    join(target, 'prebuilds', binary),
  );

  // node-pty (the terminal cloud runs start Claude Code in) uses Node-API
  // too: its scripts, and this platform's binary, prebuilt (Windows, macOS)
  // or built at install (Linux).
  const ptyRoot = packageRoot(hostRequire, 'node-pty');
  const ptyTarget = `${out}/host/node_modules/node-pty`;
  for (const part of [
    'lib',
    'build/Release',
    `prebuilds/${process.platform}-${process.arch}`,
  ]) {
    if (existsSync(join(ptyRoot, part)))
      cpSync(join(ptyRoot, part), join(ptyTarget, part), { recursive: true });
  }
  copyFileSync(join(ptyRoot, 'package.json'), join(ptyTarget, 'package.json'));
  copyFileSync(join(ptyRoot, 'LICENSE'), join(ptyTarget, 'LICENSE'));

  // sqlite-vec finds its extension in the package for this platform. It
  // ships none for some (Windows on Arm); the host then has no search by
  // meaning but works otherwise.
  const vecPackage = `sqlite-vec-${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  const vecFile = `vec0.${{ win32: 'dll', darwin: 'dylib' }[process.platform] ?? 'so'}`;
  let vecRoot;
  try {
    vecRoot = dirname(
      createRequire(hostRequire.resolve('sqlite-vec')).resolve(
        `${vecPackage}/${vecFile}`,
      ),
    );
  } catch {
    console.warn(`No ${vecPackage}: search by meaning is off in this build.`);
  }
  if (vecRoot) {
    cpSync(vecRoot, `${out}/host/node_modules/${vecPackage}`, {
      recursive: true,
    });
  }

  // onnxruntime-node uses Node-API too; only this platform's binaries ship.
  const transformersRequire = createRequire(
    hostRequire.resolve('@huggingface/transformers'),
  );
  const ortRoot = packageRoot(transformersRequire, 'onnxruntime-node');
  const ortTarget = `${out}/host/node_modules/onnxruntime-node`;
  cpSync(join(ortRoot, 'dist'), join(ortTarget, 'dist'), { recursive: true });
  copyFileSync(join(ortRoot, 'package.json'), join(ortTarget, 'package.json'));
  const ortBinaries = join('bin', 'napi-v6', process.platform, process.arch);
  cpSync(join(ortRoot, ortBinaries), join(ortTarget, ortBinaries), {
    recursive: true,
  });
  const commonRoot = packageRoot(
    createRequire(join(ortRoot, 'package.json')),
    'onnxruntime-common',
  );
  cpSync(commonRoot, `${out}/host/node_modules/onnxruntime-common`, {
    recursive: true,
  });
}

await Promise.all(builds);
rmSync(`${out}/host-stubs`, { recursive: true, force: true });
// The developers' views must not ride along into the shipped app: esbuild
// drops them only while nothing at their modules' top level has effects.
// The renderer is not minified, so its module path comments are there to
// find; its title catches a minified one too.
const renderer = packaging ? readFileSync(`${out}/renderer.js`, 'utf8') : '';
if (
  renderer.includes('src/renderer/gallery/') ||
  renderer.includes('Component gallery')
) {
  throw new Error('The component gallery is in the packaged renderer.');
}

for (const file of ['index.html', 'capture.html']) {
  copyFileSync(`src/renderer/${file}`, `${out}/${file}`);
}
// The tokens, then the colour roles generated from the default theme.
writeFileSync(
  `${out}/theme.css`,
  `${readFileSync('src/renderer/theme.css', 'utf8')}\n${themeCss(DEFAULT_THEME)}`,
);
// Inter, from the app's own files (no network, CSP font-src 'self'): every
// script's subset with the optical size axis, so large sizes draw as Inter
// Display, upright and italic (pages are written in Inter, and their italics
// must be real ones). Each window links fonts.css before theme.css.
const inter = packageRoot(
  createRequire(import.meta.url),
  '@fontsource-variable/inter',
);
mkdirSync(`${out}/fonts`, { recursive: true });
for (const file of readdirSync(join(inter, 'files'))) {
  if (
    file.endsWith('-opsz-normal.woff2') ||
    file.endsWith('-opsz-italic.woff2')
  )
    copyFileSync(join(inter, 'files', file), `${out}/fonts/${file}`);
}
copyFileSync(join(inter, 'LICENSE'), `${out}/fonts/LICENSE-Inter.txt`);
// KaTeX's sheet and fonts for equations in pages, from the app's own files
// like Inter. Each window that shows pages links katex.css. Only the woff2
// fonts are copied, and the sheet asks for nothing else.
const katex = packageRoot(createRequire(import.meta.url), 'katex');
mkdirSync(`${out}/fonts/katex`, { recursive: true });
for (const file of readdirSync(join(katex, 'dist', 'fonts'))) {
  if (file.endsWith('.woff2'))
    copyFileSync(
      join(katex, 'dist', 'fonts', file),
      `${out}/fonts/katex/${file}`,
    );
}
copyFileSync(join(katex, 'LICENSE'), `${out}/fonts/LICENSE-KaTeX.txt`);
writeFileSync(
  `${out}/katex.css`,
  readFileSync(join(katex, 'dist', 'katex.min.css'), 'utf8')
    .replace(
      /,url\(fonts\/[\w-]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g,
      '',
    )
    .replaceAll('url(fonts/', 'url(fonts/katex/'),
);
// The icons are copied into the code (THIRD-PARTY-NOTICES.md): their licence
// goes along.
copyFileSync('licenses/LICENSE-Lucide.txt', `${out}/LICENSE-Lucide.txt`);
writeFileSync(
  `${out}/fonts.css`,
  ['opsz.css', 'opsz-italic.css']
    .map((sheet) => readFileSync(join(inter, sheet), 'utf8'))
    .join('\n')
    .replaceAll('url(./files/', 'url(fonts/')
    // A local file loads at once: draw nothing until it has, rather than
    // flash the fallback font.
    .replaceAll('font-display: swap', 'font-display: block'),
);
// The user guide, for Help: the same pages GitHub Pages publishes, as the
// allow-listed tree main serves to windows (src/help/).
writeFileSync(
  `${out}/guide.json`,
  JSON.stringify(await buildGuide(join(import.meta.dirname, '../../guide'))),
);
// Browser extensions' API script, which extension support loads into each
// profile's pages from next to main.js (extension-sessions.ts), and the
// Chrome Web Store's, which lets its pages install (web-store-sessions.ts).
for (const [name, file] of [
  ['electron-chrome-extensions', 'chrome-extension-api.preload.js'],
  ['electron-chrome-web-store', 'chrome-web-store.preload.js'],
]) {
  copyFileSync(
    createRequire(import.meta.url).resolve(`${name}/preload`),
    `${out}/${file}`,
  );
}
// The window icon (see app-windows.ts) and the notification area's
// (background/tray.ts); packaging reads icon/ directly.
// Each tray glyph comes plain, with a red dot (attention) and grey (away).
const trayIcons = ['light', 'dark'].flatMap((taskbar) =>
  ['', '-attention', '-away'].flatMap((state) =>
    ['ico', 'png'].map((type) => `tray-${taskbar}${state}.${type}`),
  ),
);
for (const file of ['icon.ico', 'icon.png', ...trayIcons]) {
  copyFileSync(`icon/${file}`, `${out}/${file}`);
}

/**
 * The diagram frame's page with its script inside it: the frame is
 * sandboxed (an opaque origin, in a process of its own), which may not load
 * a script from a file, so its policy allows this one script by its hash.
 */
function writeDiagramFrame(script) {
  if (/<\/script/i.test(script))
    throw new Error('diagram-frame.js ends its script tag');
  const hash = createHash('sha256').update(script).digest('base64');
  const page = readFileSync('src/renderer/diagrams/diagram-frame.html', 'utf8')
    .replace("'SCRIPT_HASH'", `'sha256-${hash}'`)
    .replace('<script></script>', () => `<script>${script}</script>`);
  writeFileSync(`${out}/diagram-frame.html`, page);
}
