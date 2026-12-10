import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildGuide, linkTarget, pagePath, slugify } from './build-guide.ts';
import type { GuideElement, GuideNode } from './guide.ts';

const GUIDE = join(import.meta.dirname, '../../../../guide');

/** A guide in a scratch folder: a sidebar of one group and its pages. */
function scratchGuide(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'guide-'));
  mkdirSync(join(root, '.vitepress'));
  mkdirSync(join(root, 'public', 'shots'), { recursive: true });
  const items = Object.keys(files)
    .filter((file) => file.endsWith('.md'))
    .map((file) => ({ text: file, link: `/${file.replace(/\.md$/, '')}` }));
  writeFileSync(
    join(root, '.vitepress', 'sidebar.ts'),
    `export const SIDEBAR = ${JSON.stringify([{ text: 'Group', items }])};`,
  );
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

function find(nodes: GuideNode[], tag: string): GuideElement | undefined {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    if (node.tag === tag) return node;
    const inner = find(node.children, tag);
    if (inner) return inner;
  }
  return undefined;
}

describe('the bundled guide', () => {
  it('holds every page of the real guide in contents order', async () => {
    const guide = await buildGuide(GUIDE);
    const paths = guide.pages.map((page) => page.path);
    expect(paths.slice(0, 3)).toEqual([
      'start/install',
      'start/first-start',
      'start/projects',
    ]);
    expect(paths).toContain('settings/index');
    expect(paths).toContain('reference/shortcuts');
    const pages = guide.pages.find((page) => page.path === 'use/pages');
    expect(pages?.title).toBe('Pages');
    expect(pages?.group).toBe('Use Ariadne');
    expect(guide.images['page.png']).toMatch(/^iVBORw0KGgo/);
  });

  it('keeps allow-listed elements, anchors and links', async () => {
    const root = scratchGuide({
      'a.md': [
        '# Start here',
        '',
        'See [the other page](/b#keys-and-more) or [the site](https://example.com).',
        '',
        '## Keys and more',
        '',
        '| Keys | What |',
        '| ---- | ---- |',
        '| `Ctrl K` | Search |',
        '',
        '<script>alert(1)</script>',
      ].join('\n'),
      'b.md': '# Other\n\n## Keys and more\n',
    });
    const guide = await buildGuide(root);
    const [a] = guide.pages;
    expect(a?.title).toBe('Start here');
    const links = (a?.blocks ?? []).flatMap((node) =>
      typeof node === 'string' ? [] : node.children,
    );
    expect(links).toContainEqual({
      tag: 'a',
      page: 'b',
      anchor: 'keys-and-more',
      children: ['the other page'],
    });
    expect(links).toContainEqual({
      tag: 'a',
      href: 'https://example.com',
      children: ['the site'],
    });
    expect(find(a?.blocks ?? [], 'h2')?.id).toBe('keys-and-more');
    expect(find(a?.blocks ?? [], 'td')?.children).toEqual([
      { tag: 'code', children: ['Ctrl K'] },
    ]);
    // Raw HTML stays text: no element the guide didn't allow is made.
    expect(JSON.stringify(a?.blocks)).not.toContain('"tag":"script"');
    expect(JSON.stringify(a?.blocks)).toContain('<script>alert(1)</script>');
  });

  it('leaves out pages marked for the site only, and links to them go there', async () => {
    const root = scratchGuide({
      'a.md': '# A\n\nSee [the list](/news#latest).\n',
      'news.md': '# News\n\n## Latest\n',
    });
    writeFileSync(
      join(root, '.vitepress', 'sidebar.ts'),
      `export const SIDEBAR = ${JSON.stringify([
        {
          text: 'Group',
          items: [
            { text: 'A', link: '/a' },
            { text: 'News', link: '/news', help: false },
          ],
        },
      ])};`,
    );
    const guide = await buildGuide(root);
    expect(guide.pages.map((page) => page.path)).toEqual(['a']);
    expect(find(guide.pages[0]?.blocks ?? [], 'a')).toEqual({
      tag: 'a',
      href: 'https://thomasmuys.github.io/ariadne/news#latest',
      children: ['the list'],
    });
  });

  it('refuses links to pages or screenshots the guide does not have', async () => {
    await expect(
      buildGuide(scratchGuide({ 'a.md': '# A\n\n[gone](/nowhere)\n' })),
    ).rejects.toThrow(/links to nowhere/);
    await expect(
      buildGuide(
        scratchGuide({ 'a.md': '# A\n\n[gone](/b#nope)\n', 'b.md': '# B\n' }),
      ),
    ).rejects.toThrow(/b#nope/);
    await expect(
      buildGuide(scratchGuide({ 'a.md': '# A\n\n![shot](/shots/none.png)\n' })),
    ).rejects.toThrow(/none\.png/);
    await expect(
      buildGuide(
        scratchGuide({ 'a.md': '# A\n\n![shot](https://x.test/a.png)\n' }),
      ),
    ).rejects.toThrow(/shots/);
  });
});

describe('guide links', () => {
  it('names pages the way the sidebar does', () => {
    expect(pagePath('/use/pages')).toBe('use/pages');
    expect(pagePath('/settings/')).toBe('settings/index');
    expect(pagePath('/use/pages.md')).toBe('use/pages');
  });

  it('resolves absolute, relative and same-page links', () => {
    expect(linkTarget('/use/tasks#boards', 'use/pages')).toEqual({
      page: 'use/tasks',
      anchor: 'boards',
    });
    expect(linkTarget('./tasks', 'use/pages')).toEqual({ page: 'use/tasks' });
    expect(linkTarget('#trash', 'use/pages')).toEqual({
      page: 'use/pages',
      anchor: 'trash',
    });
  });

  it('refuses links that would leave Help other than https', () => {
    expect(() => linkTarget('mailto:a@b.test', 'use/pages')).toThrow();
    expect(() => linkTarget('javascript:alert(1)', 'use/pages')).toThrow();
    expect(() => linkTarget('file:///etc/passwd', 'use/pages')).toThrow();
    expect(() => linkTarget('http://example.com', 'use/pages')).toThrow();
  });

  it('gives headings the published guide’s anchors', () => {
    expect(slugify('Link pages, tasks and conversations')).toBe(
      'link-pages-tasks-and-conversations',
    );
    expect(slugify('Home, Today and quick capture')).toBe(
      'home-today-and-quick-capture',
    );
    expect(slugify('2 factor')).toBe('_2-factor');
  });
});
