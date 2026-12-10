// Fails the guide's build when a link points at a heading that does not
// exist. VitePress checks that linked pages exist, but not their anchors, and
// headings are renamed as the app changes. Run after `vitepress build`.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIST = join(import.meta.dirname, '.vitepress', 'dist');
const BASE = '/ariadne/';

/** Every HTML file under `dir`, as paths relative to DIST. */
function pages(dir = '') {
  return readdirSync(join(DIST, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return pages(path);
      return entry.name.endsWith('.html') ? [path] : [];
    },
  );
}

/** The built file a site path such as `use/tasks` or `settings/` serves. */
function fileFor(path) {
  const candidates =
    path.endsWith('/') || path === ''
      ? [`${path}index.html`]
      : [`${path}.html`, `${path}/index.html`];
  return candidates.map((file) => join(DIST, file)).find(existsSync);
}

const ids = new Map();
function idsOf(file) {
  if (!ids.has(file)) {
    const html = readFileSync(file, 'utf8');
    ids.set(
      file,
      new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])),
    );
  }
  return ids.get(file);
}

const broken = [];
for (const page of pages()) {
  const html = readFileSync(join(DIST, page), 'utf8');
  for (const [, target] of html.matchAll(/href="([^"]*#[^"]+)"/g)) {
    const [path, anchor] = target.split('#');
    let file;
    if (path === '') file = join(DIST, page);
    else if (path.startsWith(BASE)) file = fileFor(path.slice(BASE.length));
    else continue;
    if (!file || !idsOf(file).has(decodeURIComponent(anchor))) {
      broken.push(`${page}: ${target}`);
    }
  }
}

if (broken.length > 0) {
  console.error(`Links to headings that do not exist:\n${broken.join('\n')}`);
  process.exit(1);
}
