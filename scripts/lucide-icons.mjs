// Writes the app's icons (apps/desktop/src/renderer/icon-paths.ts) from Lucide
// (https://lucide.dev, ISC licence), so the app draws one set with no runtime
// dependency. To add an icon, add it to ICONS and run, with the icons folder
// of the lucide-static package:
//
//   cd "$(mktemp -d)" && npm pack lucide-static@<version> && tar xzf lucide-static-*.tgz
//   node scripts/lucide-icons.mjs <that folder>/package
//
// Each shape of an icon becomes one SVG path in Lucide's 24 × 24 box:
// circles, rects, lines and polylines are turned into path commands with the
// same shape. Shapes stay separate paths, since a path that starts with a
// relative move would land elsewhere once joined to the one before.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The app's name for each icon, its Lucide name, and what it is for. */
const ICONS = [
  ['back', 'arrow-left', 'Go back (the browser, Help).'],
  ['forward', 'arrow-right', 'Go forward.'],
  ['reload', 'rotate-cw', 'Load again.'],
  ['stop', 'x', 'Stop loading.'],
  ['close', 'x', 'Close, or remove a chip.'],
  ['plus', 'plus', 'Add or create.'],
  ['minus', 'minus', 'Take away.'],
  ['check', 'check', 'The chosen value in a menu.'],
  ['more', 'ellipsis', 'More actions, in a menu.'],
  ['chevronDown', 'chevron-down', 'Opens a menu; the next match.'],
  ['chevronUp', 'chevron-up', 'The previous match.'],
  ['chevronLeft', 'chevron-left', 'The previous answer, day or month.'],
  ['chevronRight', 'chevron-right', 'The next answer, day or month.'],
  ['calendar', 'calendar', 'A date, or the calendar.'],
  ['repeat', 'repeat', 'A task that repeats.'],
  ['filter', 'list-filter', 'Filter a list.'],
  ['display', 'sliders-horizontal', 'How a list is shown.'],
  ['sort', 'arrow-up-down', 'Sort a list.'],
  ['search', 'search', 'Search (the title bar).'],
  ['menu', 'menu', "The title bar's menu."],
  ['star', 'star', 'A favourite or bookmark (filled when on).'],
  ['trash', 'trash-2', 'Trash.'],
  ['link', 'link', 'A link (the formatting toolbar).'],
  ['code', 'code', 'Code (the formatting toolbar).'],
  ['highlight', 'highlighter', 'Highlight (the formatting toolbar).'],
  ['settings', 'settings', 'Settings.'],
  ['sidebar', 'panel-left', 'Hide or show the sidebar.'],
  ['pulse', 'activity', "The app's status."],
  ['home', 'house', 'Home.'],
  ['grid', 'layout-grid', 'All projects.'],
  ['inbox', 'inbox', 'Inbox.'],
  ['today', 'sun', 'Today.'],
  ['upcoming', 'calendar-range', 'Upcoming: the next seven days.'],
  ['tasks', 'list-todo', 'Tasks.'],
  ['pages', 'file-text', 'Pages.'],
  ['chat', 'message-square', 'Chat.'],
  ['agents', 'bot', 'Agent runs.'],
  ['browser', 'globe', 'The browser.'],
  ['mail', 'mail', 'Mail.'],
  ['history', 'history', 'History.'],
  ['folder', 'folder', 'Files and folders.'],
  ['database', 'database', 'Databases.'],
  ['sprints', 'iteration-ccw', 'Sprints.'],
  ['artifacts', 'shapes', 'Artifacts.'],
  ['usage', 'chart-column', 'Usage: tokens and what they would have cost.'],
  ['statusTodo', 'circle', 'A task to do.'],
  ['statusDoing', 'contrast', 'A task in progress.'],
  ['statusDone', 'circle-check', 'A finished task.'],
  ['statusCancelled', 'circle-x', 'A cancelled task.'],
  ['priorityNone', 'minus', 'No priority.'],
  ['priorityLow', 'signal-low', 'Low priority.'],
  ['priorityMedium', 'signal-medium', 'Medium priority.'],
  ['priorityHigh', 'signal-high', 'High priority.'],
  ['priorityUrgent', 'square-exclamation-point', 'Urgent.'],
  ['sound', 'volume-2', 'A web tab plays sound; pressing it mutes the tab.'],
  ['muted', 'volume-x', 'A muted web tab; pressing it turns its sound on.'],
  ['instructions', 'scroll-text', "A project's instructions."],
  ['memory', 'brain', "A project's memory."],
  ['sharedFiles', 'folder-open', "A project's shared files."],
  ['repository', 'git-branch', 'A Git repository and its branch.'],
  ['file', 'file', 'A file in a folder.'],
  ['folderPlus', 'folder-plus', 'Make a new folder.'],
  ['up', 'arrow-up', 'Up a level, to the folder that holds this one.'],
  [
    'reveal',
    'folder-search',
    'Show a file or folder in the system file manager.',
  ],
];

const OUT = 'apps/desktop/src/renderer/icon-paths.ts';
const folder = process.argv[2];
if (!folder) {
  console.error('Usage: node scripts/lucide-icons.mjs <lucide-static folder>');
  process.exit(1);
}
const { version } = JSON.parse(
  readFileSync(join(folder, 'package.json'), 'utf8'),
);

/** The attributes of one SVG element, as numbers where they are numbers. */
function attributes(text) {
  /** @type {Record<string, string>} */
  const found = {};
  for (const [, name, value] of text.matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g))
    found[name] = value;
  return found;
}

const n = (value) => Number(value ?? 0);

/** One SVG shape as path commands. */
function toPath(tag, a) {
  switch (tag) {
    case 'path':
      return a.d;
    case 'line':
      return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
    case 'polyline':
    case 'polygon': {
      const numbers = a.points.trim().split(/[\s,]+/);
      const pairs = [];
      for (let at = 0; at + 1 < numbers.length; at += 2)
        pairs.push(`${numbers[at]} ${numbers[at + 1]}`);
      const [first, ...rest] = pairs;
      return `M${first}L${rest.join(' ')}${tag === 'polygon' ? 'Z' : ''}`;
    }
    case 'circle':
    case 'ellipse': {
      const rx = n(a.r ?? a.rx);
      const ry = n(a.r ?? a.ry);
      const cx = n(a.cx);
      const cy = n(a.cy);
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
    }
    case 'rect': {
      const x = n(a.x);
      const y = n(a.y);
      const w = n(a.width);
      const h = n(a.height);
      const rx = Math.min(n(a.rx ?? a.ry), w / 2);
      const ry = Math.min(n(a.ry ?? a.rx), h / 2);
      if (!rx) return `M${x} ${y}h${w}v${h}h${-w}Z`;
      return (
        `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}` +
        `v${h - 2 * ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}` +
        `h${-(w - 2 * rx)}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}` +
        `v${-(h - 2 * ry)}a${rx} ${ry} 0 0 1 ${rx} ${-ry}Z`
      );
    }
    default:
      throw new Error(`Unknown SVG element <${tag}>`);
  }
}

/** The shapes of a Lucide icon, one path each. */
function lucidePaths(name) {
  const svg = readFileSync(join(folder, 'icons', `${name}.svg`), 'utf8');
  const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1);
  const parts = [];
  for (const [, tag, rest = ''] of body.matchAll(
    /<([a-z]+)(?:\s([^>]*?))?\/?>/g,
  )) {
    const a = attributes(rest);
    if (a.fill && a.fill !== 'none')
      throw new Error(`${name} has a filled shape, which the app can't draw`);
    const d = toPath(tag, a);
    if (/undefined|NaN/.test(d))
      throw new Error(`${name}: can't read <${tag}>`);
    parts.push(d);
  }
  if (parts.length === 0) throw new Error(`${name} has no shapes`);
  return parts;
}

const entries = ICONS.map(
  ([app, lucide, use]) =>
    `  /** ${use} Lucide: ${lucide}. */\n  ${app}: [${lucidePaths(lucide)
      .map((d) => `'${d}'`)
      .join(', ')}],`,
);

writeFileSync(
  OUT,
  `// Generated by scripts/lucide-icons.mjs from lucide-static ${version}; don't edit.
// Lucide icons, ISC licence: see THIRD-PARTY-NOTICES.md.

/** The icons the app draws, as SVG paths in Lucide's 24 × 24 box. */
export const ICON_PATHS = {
${entries.join('\n')}
} as const;
`,
);
execFileSync('pnpm', ['prettier', '--write', OUT], { stdio: 'inherit' });
console.log(`Wrote ${ICONS.length} icons to ${OUT}`);
