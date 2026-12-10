import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  GUIDE_TAGS,
  guideText,
  type GuideBundle,
  type GuideElement,
  type GuideNode,
  type GuidePage,
  type GuideTag,
} from './guide.ts';

/** The guide's contents, as `guide/.vitepress/sidebar.ts` declares them. */
interface SidebarGroup {
  text: string;
  link?: string;
  items: { text: string; link: string; help?: false }[];
}

/** The published guide, where links to pages Help leaves out go. */
const PUBLISHED = 'https://thomasmuys.github.io/ariadne/';

// Raw HTML in the guide shows as text: the app never draws HTML it is sent.
const markdown = new MarkdownIt({ html: false, linkify: false });

/**
 * Reads the guide in `guideRoot` (the repository's `guide/`) into the bundle
 * the app ships: its pages in contents order, each as an element tree, and
 * the screenshots they show. Throws on a link to a page or image the guide
 * doesn't have, so a broken guide fails the build instead of the Help view.
 */
export async function buildGuide(guideRoot: string): Promise<GuideBundle> {
  const sidebarFile = pathToFileURL(
    join(guideRoot, '.vitepress', 'sidebar.ts'),
  ).href;
  const { SIDEBAR } = (await import(sidebarFile)) as {
    SIDEBAR: SidebarGroup[];
  };
  const entries = SIDEBAR.flatMap((group) => [
    ...(group.link ? [{ text: group.text, link: group.link, group }] : []),
    ...group.items
      .filter((item) => item.help !== false)
      .map((item) => ({ ...item, group })),
  ]);
  const leftOut = new Set(
    SIDEBAR.flatMap((group) => group.items)
      .filter((item) => item.help === false)
      .map((item) => pagePath(item.link)),
  );
  const pages: GuidePage[] = entries.map(({ text, link, group }) => {
    const path = pagePath(link);
    const source = readFileSync(join(guideRoot, `${path}.md`), 'utf8');
    const blocks = toTree(markdown.parse(source, {}), path);
    const heading = blocks.find(
      (node) => typeof node !== 'string' && node.tag === 'h1',
    );
    return {
      path,
      title: heading ? guideText(heading) : text,
      group: group.text,
      label: text,
      blocks,
    };
  });
  const images: Record<string, string> = {};
  const known = new Set(pages.map((page) => page.path));
  const anchors = new Map(
    pages.map((page) => [
      page.path,
      new Set([...elements(page.blocks)].flatMap((node) => node.id ?? [])),
    ]),
  );
  for (const page of pages) {
    for (const element of elements(page.blocks)) {
      if (element.page !== undefined && leftOut.has(element.page)) {
        // A page Help can't show opens on the published guide instead.
        element.href = `${PUBLISHED}${element.page}${element.anchor ? `#${element.anchor}` : ''}`;
        delete element.page;
        delete element.anchor;
      }
      if (element.page !== undefined && !known.has(element.page)) {
        throw new Error(`${page.path} links to ${element.page}, not in Help.`);
      }
      if (
        element.page !== undefined &&
        element.anchor !== undefined &&
        !anchors.get(element.page)?.has(element.anchor)
      ) {
        throw new Error(
          `${page.path} links to ${element.page}#${element.anchor}, a heading it doesn't have.`,
        );
      }
      if (element.src !== undefined && !(element.src in images)) {
        const file = join(guideRoot, 'public', 'shots', element.src);
        if (!existsSync(file)) {
          throw new Error(
            `${page.path} shows ${element.src}, which is missing.`,
          );
        }
        images[element.src] = readFileSync(file).toString('base64');
      }
    }
  }
  return { pages, images };
}

/** `/use/pages` to `use/pages`, `/settings/` to `settings/index`. */
export function pagePath(link: string): string {
  const path = link.replace(/^\/+/, '').replace(/\.(md|html)$/, '');
  return path === '' || path.endsWith('/') ? `${path}index` : path;
}

/** Every element in `nodes`, depth first. */
function* elements(nodes: GuideNode[]): Generator<GuideElement> {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    yield node;
    yield* elements(node.children);
  }
}

const ALLOWED = new Set<string>(GUIDE_TAGS);
const isGuideTag = (tag: string): tag is GuideTag => ALLOWED.has(tag);

/**
 * markdown-it's token stream as an element tree. Tags outside `GUIDE_TAGS`
 * keep their children but lose the element; headings get the published
 * guide's anchors.
 */
function toTree(tokens: Token[], page: string): GuideNode[] {
  const root: GuideElement = { tag: 'p', children: [] };
  const stack: GuideElement[] = [root];
  const ids = new Map<string, number>();
  const top = () => stack[stack.length - 1] ?? root;
  const add = (node: GuideNode) => top().children.push(node);

  const walk = (list: Token[]) => {
    for (const token of list) {
      if (token.type === 'inline') {
        walk(token.children ?? []);
      } else if (token.nesting === 1) {
        const element = open(token, page);
        if (element) {
          add(element);
          stack.push(element);
        } else {
          // A wrapper the guide doesn't keep: its children go to the parent.
          stack.push({ tag: 'p', children: top().children });
        }
      } else if (token.nesting === -1) {
        const closed = stack.pop();
        if (closed && /^h[1-4]$/.test(closed.tag)) {
          closed.id = uniqueId(slugify(guideText(closed)), ids);
        }
      } else {
        const leaf = leafOf(token, page);
        if (leaf !== undefined) add(leaf);
      }
    }
  };
  walk(tokens);
  return root.children;
}

function open(token: Token, page: string): GuideElement | undefined {
  // Tight lists hide their paragraphs: the items hold the text directly.
  if (token.hidden || !isGuideTag(token.tag)) return undefined;
  const element: GuideElement = { tag: token.tag, children: [] };
  if (token.tag === 'a')
    Object.assign(element, linkTarget(token.attrGet('href') ?? '', page));
  return element;
}

function leafOf(token: Token, page: string): GuideNode | undefined {
  switch (token.type) {
    case 'text':
      return token.content === '' ? undefined : token.content;
    case 'softbreak':
      return ' ';
    case 'hardbreak':
      return { tag: 'br', children: [] };
    case 'hr':
      return { tag: 'hr', children: [] };
    case 'code_inline':
      return { tag: 'code', children: [token.content] };
    case 'fence':
    case 'code_block':
      return {
        tag: 'pre',
        children: [{ tag: 'code', children: [token.content] }],
      };
    case 'image':
      return imageOf(token, page);
    case 'html_inline':
    case 'html_block':
      return token.content;
    default:
      return undefined;
  }
}

function imageOf(token: Token, page: string): GuideElement {
  const source = token.attrGet('src') ?? '';
  const match = /^\/shots\/([\w.-]+\.png)$/i.exec(source);
  if (!match?.[1]) {
    throw new Error(
      `${page} shows ${source}: Help shows /shots/ PNG images only.`,
    );
  }
  return { tag: 'img', children: [], src: match[1], alt: token.content };
}

/** Where a link in `page` goes: another guide page, or outside the guide. */
export function linkTarget(
  href: string,
  page: string,
): Pick<GuideElement, 'page' | 'anchor' | 'href'> {
  if (/^https:/i.test(href)) return { href };
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) {
    throw new Error(`${page} links to ${href}: only https links leave Help.`);
  }
  const [path = '', anchor] = href.split('#', 2);
  const target =
    path === ''
      ? page
      : pagePath(
          path.startsWith('/')
            ? path
            : posix.join(posix.dirname(`/${page}`), path),
        );
  return anchor ? { page: target, anchor } : { page: target };
}

// The published guide's heading anchors, as VitePress makes them
// (@mdit-vue/shared's slugify), so links work the same in both.
const CONTROL = /\p{Cc}/gu;
const SPECIAL = /[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g;
const COMBINING = /[\u0300-\u036F]/g;

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(COMBINING, '')
    .replace(CONTROL, '')
    .replace(SPECIAL, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, '_$1')
    .toLowerCase();
}

function uniqueId(slug: string, ids: Map<string, number>): string {
  const seen = ids.get(slug) ?? 0;
  ids.set(slug, seen + 1);
  return seen === 0 ? slug : `${slug}-${seen}`;
}
