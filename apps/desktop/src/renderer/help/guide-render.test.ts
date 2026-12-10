// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { SIDEBAR } from '../../../../../guide/.vitepress/sidebar.ts';
import { pagePath } from '../../help/build-guide.ts';
import { PAGE_COMMANDS } from './guide-actions.ts';
import { renderGuide } from './guide-render.ts';

function render(...nodes: Parameters<typeof renderGuide>[0]) {
  const options = {
    image: (name: string) => (name === 'a.png' ? 'blob:a' : undefined),
    openPage: vi.fn(),
    openLink: vi.fn(),
  };
  const root = document.createElement('div');
  root.append(...renderGuide(nodes, options));
  return { root, ...options };
}

describe('rendering a guide page', () => {
  it('draws the tree as elements, with text kept as text', () => {
    const { root } = render(
      { tag: 'h2', id: 'keys', children: ['Keys'] },
      {
        tag: 'p',
        children: [
          '<img src=x onerror=alert(1)> and ',
          { tag: 'code', children: ['Ctrl K'] },
        ],
      },
    );
    expect(root.querySelector('h2')?.id).toBe('help-keys');
    expect(root.querySelector('p')?.textContent).toBe(
      '<img src=x onerror=alert(1)> and Ctrl K',
    );
    expect(root.querySelector('img')).toBeNull();
  });

  it('keeps links to guide pages in Help and sends others to the browser', () => {
    const { root, openPage, openLink } = render({
      tag: 'p',
      children: [
        { tag: 'a', page: 'use/tasks', anchor: 'boards', children: ['Boards'] },
        { tag: 'a', href: 'https://example.com', children: ['Site'] },
      ],
    });
    const [inside, outside] = root.querySelectorAll('a');
    inside?.click();
    expect(openPage).toHaveBeenCalledWith('use/tasks', 'boards');
    outside?.click();
    expect(openLink).toHaveBeenCalledWith('https://example.com');
  });

  it('shows bundled screenshots, and their words when one is missing', () => {
    const { root } = render(
      { tag: 'img', src: 'a.png', alt: 'A page', children: [] },
      { tag: 'img', src: 'b.png', alt: 'Gone', children: [] },
    );
    expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:a');
    expect(root.querySelector('img')?.alt).toBe('A page');
    expect(root.textContent).toContain('Gone');
  });
});

describe('guide page buttons', () => {
  it('name only pages the guide has', () => {
    const pages = SIDEBAR.flatMap((group) => [
      ...(group.link ? [group.link] : []),
      ...group.items.map((item) => item.link),
    ]).map(pagePath);
    for (const page of Object.keys(PAGE_COMMANDS))
      expect(pages).toContain(page);
  });
});
