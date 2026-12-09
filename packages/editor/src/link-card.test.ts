// @vitest-environment happy-dom
import { fileUrl } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { linkOnlyPaste } from './index.ts';
import { LinkCard } from './link-card.ts';

const IMAGE = fileUrl('0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f');

function render(content: unknown) {
  const editor = new Editor({
    extensions: [StarterKit, LinkCard],
    content: content as string,
  });
  const html = editor.getHTML();
  const json = editor.getJSON();
  editor.destroy();
  return { html, json };
}

describe('LinkCard', () => {
  it('renders title, description, site and a stored image as text', () => {
    const { html } = render({
      type: 'doc',
      content: [
        {
          type: 'linkCard',
          attrs: {
            url: 'https://example.com/loom',
            title: '<b>Looms</b>',
            description: 'All about looms',
            siteName: 'Example',
            image: IMAGE,
          },
        },
      ],
    });
    expect(html).toContain('href="https://example.com/loom"');
    expect(html).toContain('&lt;b&gt;Looms&lt;/b&gt;');
    expect(html).toContain('All about looms');
    expect(html).toContain(`src="${IMAGE}"`);
  });

  it('drops unsafe addresses and outside images', () => {
    const { html } = render({
      type: 'doc',
      content: [
        {
          type: 'linkCard',
          attrs: {
            url: 'javascript:alert(1)',
            image: 'file://attacker/share/x.png',
          },
        },
      ],
    });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('file:');
    expect(html).not.toContain('href=');
  });

  it('round-trips through HTML and refuses non-web links in pasted HTML', () => {
    const { json } = render(
      `<a data-link-card href="https://example.com/"><span class="link-card-title">Ex</span><img src="${IMAGE}"></a>` +
        '<a data-link-card href="javascript:alert(1)">x</a>',
    );
    const cards = (json.content ?? []).filter((n) => n.type === 'linkCard');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.attrs).toMatchObject({
      url: 'https://example.com/',
      title: 'Ex',
      image: IMAGE,
    });
  });
});

describe('linkOnlyPaste', () => {
  const text = (value: string) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    return data;
  };

  it('finds a single web link', () => {
    expect(linkOnlyPaste(text(' https://example.com/a?b=1 '))).toBe(
      'https://example.com/a?b=1',
    );
  });

  it('ignores text, other schemes and several links', () => {
    expect(linkOnlyPaste(text('see https://example.com'))).toBeUndefined();
    expect(linkOnlyPaste(text('javascript:alert(1)'))).toBeUndefined();
    expect(linkOnlyPaste(text('file:///etc/passwd'))).toBeUndefined();
    expect(linkOnlyPaste(text('example.com'))).toBeUndefined();
  });
});
