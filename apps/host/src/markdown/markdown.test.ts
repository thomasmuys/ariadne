import {
  Callout,
  CodeBlock,
  Highlight,
  PageTable,
  Toggle,
} from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown, MarkdownError } from './parse.ts';
import { toMarkdown } from './write.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

// As the page editor has it.
const schema = getSchema([
  StarterKit.configure({ codeBlock: false }),
  Highlight,
  CodeBlock,
  Callout,
  ...Toggle,
  ...PageTable,
  TaskList,
  TaskItem.configure({ nested: true }),
]);

/** Writes Markdown into a page the way an agent would. */
function pageFrom(markdown: string): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, fromMarkdown(markdown));
  return doc;
}

/** The page as the editor would load it; throws on an invalid document. */
function editorJson(doc: Y.Doc) {
  const node = yXmlFragmentToProseMirrorRootNode(
    doc.getXmlFragment('content'),
    schema,
  );
  node.check();
  return node.toJSON() as { content: unknown[] };
}

describe('fromMarkdown', () => {
  it('builds blocks the editor accepts', () => {
    const doc = pageFrom(
      [
        '## Plan',
        '',
        'We ship **on Friday** at *noon*, see [notes](https://example.com).',
        'Same paragraph with `code` and ~~old~~.',
        '',
        '- one',
        '- two',
        '',
        '3. third',
        '4. fourth',
        '',
        '> quoted',
        '',
        '```ts',
        'const a = 1;',
        '```',
        '',
        '---',
      ].join('\n'),
    );
    const json = editorJson(doc);
    expect(json.content.map((n) => (n as { type: string }).type)).toEqual([
      'heading',
      'paragraph',
      'bulletList',
      'orderedList',
      'blockquote',
      'codeBlock',
      'horizontalRule',
    ]);
    expect(json.content[0]).toEqual({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Plan' }],
    });
    const paragraph = json.content[1] as { content: unknown[] };
    expect(paragraph.content).toContainEqual({
      type: 'text',
      text: 'on Friday',
      marks: [{ type: 'bold' }],
    });
    expect(paragraph.content).toContainEqual(
      expect.objectContaining({
        text: 'notes',
        marks: [
          expect.objectContaining({
            type: 'link',
            attrs: expect.objectContaining({ href: 'https://example.com' }),
          }),
        ],
      }),
    );
    expect(json.content[3]).toMatchObject({
      type: 'orderedList',
      attrs: { start: 3 },
    });
  });

  it('reads to-do lists, ticked or not', () => {
    const json = editorJson(pageFrom('- [ ] call\n- [x] **book**\n- plain'));
    expect(json.content).toEqual([
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'call' }] },
            ],
          },
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'book', marks: [{ type: 'bold' }] },
                ],
              },
            ],
          },
        ],
      },
      expect.objectContaining({ type: 'bulletList' }),
    ]);
  });

  it('drops unsafe links but keeps their text', () => {
    const json = editorJson(pageFrom('[click](javascript:alert(1))'));
    expect(JSON.stringify(json)).not.toContain('javascript');
    expect(JSON.stringify(json)).toContain('click');
  });
});

describe('fromMarkdown on awkward input', () => {
  const types = (markdown: string) =>
    editorJson(pageFrom(markdown)).content.map(
      (n) => (n as { type: string }).type,
    );

  it.each([
    ['a fence language with symbols', '```c#\nx\n```'],
    ['a fence with an info string', '```js title="a.js"\nx\n```'],
    ['a four-backtick fence', '````\n```\nx\n````'],
    ['a fence inside a quote', '> ```c#\n> x'],
    ['a line separator in a heading', '# a b'],
    ['a line separator in a list item', '- a b'],
    ['an unclosed fence', '```\nx'],
  ])('finishes on %s', (_name, markdown) => {
    expect(types(markdown).length).toBeGreaterThan(0);
  });

  it('keeps a longer fence open past a shorter one', () => {
    const json = editorJson(pageFrom('````\n```\nx\n````'));
    expect(json.content).toHaveLength(1);
    expect(JSON.stringify(json)).toContain('```\\nx');
  });

  it('stays fast on input built to backtrack', () => {
    expect(
      typicalMs(() => {
        pageFrom('['.repeat(50_000));
        pageFrom(`#${' '.repeat(50_000)}x`);
        pageFrom(`${'*'.repeat(20_000)}a${'_'.repeat(20_000)}`);
        pageFrom(`[a](${'('.repeat(20_000)}`);
        pageFrom(`a${' '.repeat(150_000)}b\nc`);
      }),
    ).toBeLessThan(2000);
  });

  it('limits deep nesting', () => {
    expect(() =>
      editorJson(pageFrom(`${'> '.repeat(5000)}deep`)),
    ).not.toThrow();
    expect(() =>
      editorJson(pageFrom(`${'- '.repeat(5000)}deep`)),
    ).not.toThrow();
  });

  it('refuses more blocks than a page can take', () => {
    expect(() => fromMarkdown('a\n\n'.repeat(2001))).toThrow(MarkdownError);
  });

  it('counts nested blocks and list items toward the limit', () => {
    expect(() => fromMarkdown('- a\n'.repeat(2001))).toThrow(MarkdownError);
    expect(() => fromMarkdown('> a\n>\n'.repeat(2001))).toThrow(MarkdownError);
    expect(() => fromMarkdown('- a\n'.repeat(500))).not.toThrow();
  });

  it('gives inline code no other marks, as the editor requires', () => {
    const json = editorJson(
      pageFrom('[`foo`](https://x.example) **`bar`** *`baz`*'),
    );
    const content = (json.content[0] as { content: unknown[] }).content;
    for (const word of ['foo', 'bar', 'baz']) {
      expect(content).toContainEqual({
        type: 'text',
        text: word,
        marks: [{ type: 'code' }],
      });
    }
  });

  it('keeps underscores inside words', () => {
    expect(
      JSON.stringify(editorJson(pageFrom('use snake_case_name here'))),
    ).toContain('snake_case_name');
  });

  it('keeps parentheses in link targets', () => {
    expect(
      JSON.stringify(
        editorJson(pageFrom('[wiki](https://en.wikipedia.org/wiki/A_(b))')),
      ),
    ).toContain('https://en.wikipedia.org/wiki/A_(b)');
  });
});

describe('toMarkdown', () => {
  it('reads what the editor stored', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Title' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Plain ' },
              { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
              { type: 'hardBreak' },
              {
                type: 'text',
                text: 'link',
                marks: [{ type: 'link', attrs: { href: 'https://a.example' } }],
              },
              { type: 'text', text: ' 2*3' },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
                ],
              },
            ],
          },
          {
            type: 'codeBlock',
            attrs: { language: 'js' },
            content: [{ type: 'text', text: 'x()\ny()' }],
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    expect(toMarkdown(doc)).toBe(
      [
        '# Title',
        '',
        'Plain **bold**\\',
        '[link](https://a.example) 2\\*3',
        '',
        '- a',
        '',
        '```js',
        'x()',
        'y()',
        '```',
      ].join('\n'),
    );
  });

  it('round-trips what it writes', () => {
    const markdown = '## Notes\n\n- **one**\n- two\n\nEnd.';
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it('round-trips to-do lists', () => {
    const markdown = '- [ ] call\n- [x] book\n- [ ] \n\nEnd.';
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it.each([
    ['hard breaks', 'one\\\ntwo'],
    ['a paragraph that starts like a heading', '\\# not a heading'],
    ['a paragraph that starts like a list', '\\- not a list'],
    ['a paragraph that starts like a quote', '\\> not a quote'],
    ['a paragraph that starts like a numbered list', '1\\. not a list'],
    ['a paragraph that starts with a number', '4.5 is the speed'],
  ])('round-trips %s', (_name, markdown) => {
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it('reads and writes highlighted text as ==text==', () => {
    const markdown = 'Keep ==this== and ==**that**== in mind.';
    const paragraph = editorJson(pageFrom(markdown)).content[0];
    expect(paragraph).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Keep ' },
        { type: 'text', text: 'this', marks: [{ type: 'highlight' }] },
        { type: 'text', text: ' and ' },
        {
          type: 'text',
          text: 'that',
          marks: [{ type: 'bold' }, { type: 'highlight' }],
        },
        { type: 'text', text: ' in mind.' },
      ],
    });
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it.each([
    ['equals signs in plain text', 'a == b, c = d and x === y'],
    ['a highlight that starts and ends with =', '=x='],
  ])('keeps %s as they were', (_name, text) => {
    const doc = new Y.Doc();
    const marks = text.startsWith('=') ? [{ type: 'highlight' }] : [];
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text, marks }] },
        ],
      },
      doc.getXmlFragment('content'),
    );
    expect(editorJson(pageFrom(toMarkdown(doc))).content[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text, ...(marks.length > 0 ? { marks } : {}) }],
    });
  });

  it('escapes a paragraph that starts like a heading', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '# hi' }] },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    expect(editorJson(pageFrom(markdown)).content[0]).toMatchObject({
      type: 'paragraph',
    });
  });
});

describe('toMarkdown for blocks agents only read', () => {
  /** A page holding `nodes`, built the way y-prosemirror stores them. */
  function pageOf(...nodes: Y.XmlElement[]): Y.Doc {
    const doc = new Y.Doc();
    doc.getXmlFragment('content').insert(0, nodes);
    return doc;
  }

  function element(
    name: string,
    attributes: Record<string, unknown> = {},
    text?: string,
  ): Y.XmlElement {
    const node = new Y.XmlElement(name);
    for (const [key, value] of Object.entries(attributes))
      node.setAttribute(key, value as string);
    if (text !== undefined) node.insert(0, [new Y.XmlText(text)]);
    return node;
  }

  it('writes images, videos and link cards', () => {
    const doc = pageOf(
      element('image', { alt: 'a *cat*', src: 'https://x.test/c.png' }),
      element('videoEmbed', { provider: 'youtube', videoId: 'abc' }),
      element('linkCard', { url: 'https://x.test', title: 'X [site]' }),
      element('linkCard', { url: 'https://y.test' }),
    );
    expect(toMarkdown(doc)).toBe(
      [
        '![a \\*cat\\*](https://x.test/c.png)',
        '[Video: youtube abc]',
        '[X \\[site\\]](https://x.test)',
        '[https://y.test](https://y.test)',
      ].join('\n\n'),
    );
  });

  it('writes files as links to the stored file, by name', () => {
    const id = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
    const src = `ariadne-file://files/${id}`;
    const doc = pageOf(
      element('file', { src, name: 'Q3 [final]\nreport.pdf', size: 12 }),
      element('file', { src, name: '' }),
      element('file', { src: 'file:///etc/passwd', name: 'passwd' }),
    );
    expect(toMarkdown(doc)).toBe(
      [`[Q3 \\[final\\] report.pdf](${src})`, `[File](${src})`].join('\n\n'),
    );
  });

  it('writes numbers as they are and leaves out attributes it cannot read', () => {
    const doc = pageOf(
      element('videoEmbed', { provider: 'vimeo', videoId: 42 }),
      element('image', { alt: { text: 'x' }, src: 'https://x.test/a.png' }),
    );
    expect(toMarkdown(doc)).toBe(
      '[Video: vimeo 42]\n\n![](https://x.test/a.png)',
    );
  });

  it('keeps the text of blocks it does not know', () => {
    const wrapper = element('wrapper');
    const doc = pageOf(element('mystery', {}, 'kept'), wrapper);
    wrapper.insert(0, [element('paragraph', {}, 'inside')]);
    expect(toMarkdown(doc)).toBe('kept\n\ninside');
  });

  it('keeps heading levels between 1 and 6, and a list’s start number', () => {
    const list = element('orderedList', { start: 3 });
    list.insert(0, [element('listItem'), element('listItem')]);
    const doc = pageOf(
      element('heading', { level: 9 }, 'deep'),
      element('heading', { level: 0 }, 'none'),
      list,
    );
    (list.get(0) as Y.XmlElement).insert(0, [element('paragraph', {}, 'c')]);
    (list.get(1) as Y.XmlElement).insert(0, [element('paragraph', {}, 'd')]);
    expect(toMarkdown(doc)).toBe('###### deep\n\n# none\n\n3. c\n4. d');
  });
});

describe('page links', () => {
  const id = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';

  it('reads [Title](ariadne:page/id) as a link to that page', () => {
    const doc = pageFrom(
      `See [**Combat**](ariadne:page/${id}) and [x](ariadne:page/nope).`,
    );
    const paragraph = doc.getXmlFragment('content').get(0) as Y.XmlElement;
    const parts = paragraph.toArray();
    expect(parts).toHaveLength(3);
    const link = parts[1] as Y.XmlElement;
    expect(link.nodeName).toBe('pageLink');
    expect(link.getAttribute('pageId')).toBe(id);
    expect(link.getAttribute('title')).toBe('**Combat**');
    // A bad id stays plain text.
    expect((parts[2] as Y.XmlText).toString()).toBe(' and x.');
  });

  it('writes links with the page’s current title, or the stored one', () => {
    const doc = pageFrom(`See [Old](ariadne:page/${id}).`);
    expect(toMarkdown(doc, { titleOf: () => 'New [draft]' })).toBe(
      `See [New \\[draft\\]](ariadne:page/${id}).`,
    );
    expect(toMarkdown(doc)).toBe(`See [Old](ariadne:page/${id}).`);
  });

  it('reads back what it writes, even with brackets in the title', () => {
    const doc = pageFrom(`See [x](ariadne:page/${id}).`);
    const written = toMarkdown(doc, {
      titleOf: () => 'New [draft]\nversion',
    });
    const again = pageFrom(written);
    const link = (again.getXmlFragment('content').get(0) as Y.XmlElement)
      .toArray()
      .find((part) => part instanceof Y.XmlElement) as Y.XmlElement;
    expect(link.getAttribute('pageId')).toBe(id);
    expect(link.getAttribute('title')).toBe('New [draft] version');
    // Plain links with escaped brackets keep working too.
    expect(toMarkdown(pageFrom('[a \\] b](https://example.com)'))).toBe(
      '[a \\] b](https://example.com)',
    );
  });
});

describe('conversation links', () => {
  const id = '2d9e5c4a-0b8f-4e3c-9a7d-4f6b8c0e2a31';

  it('reads [Title](ariadne:conversation/id) as a link and writes it back', () => {
    const doc = pageFrom(
      `Asked in [Combat \\[ideas\\]](ariadne:conversation/${id}) and [x](ariadne:conversation/nope).`,
    );
    const parts = (
      doc.getXmlFragment('content').get(0) as Y.XmlElement
    ).toArray();
    const link = parts[1] as Y.XmlElement;
    expect(link.nodeName).toBe('conversationLink');
    expect(link.getAttributes()).toEqual({
      conversationId: id,
      title: 'Combat [ideas]',
    });
    expect((parts[2] as Y.XmlText).toString()).toBe(' and x.');
    expect(toMarkdown(doc)).toBe(
      `Asked in [Combat \\[ideas\\]](ariadne:conversation/${id}) and x.`,
    );
    // With the conversation's current title once it was renamed.
    expect(toMarkdown(doc, { conversationOf: () => 'Combat plan' })).toBe(
      `Asked in [Combat plan](ariadne:conversation/${id}) and x.`,
    );
  });
});

describe('mail links', () => {
  it('reads [Subject](ariadne:mail/<Message-ID>) as a mail link and writes it back', () => {
    const doc = pageFrom(
      'About [Re: \\[draft\\] (v2)](ariadne:mail/a%28b%29%40x.example) and [x](ariadne:mail/a%20b).',
    );
    const parts = (
      doc.getXmlFragment('content').get(0) as Y.XmlElement
    ).toArray();
    const link = parts[1] as Y.XmlElement;
    expect(link.nodeName).toBe('mailLink');
    expect(link.getAttributes()).toEqual({
      messageId: '<a(b)@x.example>',
      title: 'Re: [draft] (v2)',
    });
    expect((parts[2] as Y.XmlText).toString()).toBe(' and x.');
    expect(toMarkdown(doc)).toBe(
      'About [Re: \\[draft\\] (v2)](ariadne:mail/a%28b%29%40x.example) and x.',
    );
    // With the subject of the message kept now, on one line.
    expect(
      toMarkdown(doc, {
        mailOf: (id) =>
          id === '<a(b)@x.example>' ? 'New\nsubject' : undefined,
      }),
    ).toBe('About [New subject](ariadne:mail/a%28b%29%40x.example) and x.');
  });
});

describe('file links', () => {
  it('reads only absolute file: links as file chips', () => {
    const doc = pageFrom(
      '[a](file:///work/game/a.md) [b](file:relative.md) [c](file://server/share/c.md) [d](file:///x%00y) [e](file:///%zz)',
    );
    const parts = (doc.getXmlFragment('content').get(0) as Y.XmlElement)
      .toArray()
      .filter((part): part is Y.XmlElement => part instanceof Y.XmlElement);
    expect(parts.map((part) => part.getAttributes())).toEqual([
      { path: '/work/game/a.md', title: 'a' },
    ]);
  });

  it('reads a line after the path, and writes it back the same', () => {
    const markdown = [
      '[Director.cs:42](file:///work/game/Director.cs:42)',
      '[at line 7](file:///work/game/a%20b.md:7)',
      '[Notes:2026](file:///work/Notes:2026/)',
      '[zero](file:///work/z.md:0)',
      '[a:42](file:///work/a%3A42)',
      '[a:42:7](file:///work/a%3A42:7)',
    ].join(' ');
    const doc = pageFrom(markdown);
    const parts = (doc.getXmlFragment('content').get(0) as Y.XmlElement)
      .toArray()
      .filter((part): part is Y.XmlElement => part instanceof Y.XmlElement);
    expect(parts.map((part) => part.getAttributes())).toEqual([
      { path: '/work/game/Director.cs', title: 'Director.cs', line: 42 },
      { path: '/work/game/a b.md', title: 'at line 7', line: 7 },
      { path: '/work/Notes:2026/', title: 'Notes:2026' },
      { path: '/work/z.md:0', title: 'zero' },
      { path: '/work/a:42', title: 'a:42' },
      { path: '/work/a:42', title: 'a:42', line: 7 },
    ]);
    expect(toMarkdown(doc)).toBe(
      [
        '[Director.cs:42](file:///work/game/Director.cs:42)',
        '[at line 7](file:///work/game/a%20b.md:7)',
        '[Notes:2026](file:///work/Notes:2026/)',
        '[zero](file:///work/z.md%3A0)',
        '[a:42](file:///work/a%3A42)',
        '[a:42:7](file:///work/a%3A42:7)',
      ].join(' '),
    );
  });
});

describe('task chips', () => {
  const id = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';

  it('reads [T-12 Title](ariadne:task/id) as a task chip', () => {
    const doc = pageFrom(
      `Do [T-12 Ship \\[beta\\]](ariadne:task/${id}) and [x](ariadne:task/nope).`,
    );
    const parts = (
      doc.getXmlFragment('content').get(0) as Y.XmlElement
    ).toArray();
    const chip = parts[1] as Y.XmlElement;
    expect(chip.nodeName).toBe('taskMention');
    expect(chip.getAttributes()).toEqual({
      taskId: id,
      key: 'T-12',
      title: 'Ship [beta]',
    });
    expect((parts[2] as Y.XmlText).toString()).toBe(' and x.');
  });

  it('writes chips with the task’s current key and title, and reads them back', () => {
    const doc = pageFrom(`Do [T-1 Old](ariadne:task/${id}).`);
    expect(toMarkdown(doc)).toBe(`Do [T-1 Old](ariadne:task/${id}).`);
    const written = toMarkdown(doc, {
      taskOf: () => ({ key: 'T-1', title: 'New *bold*\n[draft]' }),
    });
    expect(written).toBe(
      `Do [T-1 New \\*bold\\* \\[draft\\]](ariadne:task/${id}).`,
    );
    const chip = (
      pageFrom(written).getXmlFragment('content').get(0) as Y.XmlElement
    )
      .toArray()
      .find((part) => part instanceof Y.XmlElement) as Y.XmlElement;
    expect(chip.getAttribute('title')).toBe('New *bold* [draft]');
  });
});

describe('tables, callouts and toggles', () => {
  const stats = [
    '| Stat | Value |',
    '| --- | --- |',
    '| HP | 100 |',
    '| Speed | 4\\|5 |',
  ].join('\n');

  it('reads a table with a header row', () => {
    const json = editorJson(pageFrom(stats));
    const table = json.content[0] as {
      type: string;
      content: { content: { type: string }[] }[];
    };
    expect(table.type).toBe('table');
    expect(table.content).toHaveLength(3);
    expect(table.content[0]!.content.map((cell) => cell.type)).toEqual([
      'tableHeader',
      'tableHeader',
    ]);
    expect(table.content[1]!.content[0]!.type).toBe('tableCell');
  });

  it('round-trips tables, with pipes, breaks and formatting in cells', () => {
    const markdown = [
      '| Stat | **Value** |',
      '| --- | --- |',
      '| HP | 100<br>max 200 |',
      '| Speed | 4\\|5 |',
    ].join('\n');
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it('pads short rows and drops extra cells', () => {
    const doc = pageFrom('a | b\n-|-\n1 |\n2 | 3 | 4');
    editorJson(doc);
    expect(toMarkdown(doc)).toBe(
      '| a | b |\n| --- | --- |\n| 1 |  |\n| 2 | 3 |',
    );
  });

  it('writes a table without a header with an empty one, and reads it back', () => {
    const markdown = '|  |  |\n| --- | --- |\n| a | b |';
    const doc = pageFrom(markdown);
    const json = editorJson(doc) as {
      content: { content: { content: { type: string }[] }[] }[];
    };
    expect(json.content[0]!.content).toHaveLength(1);
    expect(json.content[0]!.content[0]!.content[0]!.type).toBe('tableCell');
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('keeps a typed <br> as text in a cell', () => {
    const markdown = '| a |\n| --- |\n| x \\<br> y |';
    expect(toMarkdown(pageFrom(markdown))).toBe(markdown);
  });

  it('does not take a line with a pipe for a table without its rule', () => {
    const json = editorJson(pageFrom('a | b\nc | d'));
    expect((json.content[0] as { type: string }).type).toBe('paragraph');
  });

  it('starts a table right after a paragraph line', () => {
    const json = editorJson(pageFrom('Stats:\n| a |\n| - |\n| 1 |'));
    expect(
      json.content.map((block) => (block as { type: string }).type),
    ).toEqual(['paragraph', 'table']);
  });

  it('round-trips callouts as GitHub alerts', () => {
    const markdown =
      '> [!WARNING]\n> Do **not** ship on Friday.\n>\n> - really';
    const doc = pageFrom(markdown);
    const json = editorJson(doc);
    expect(json.content[0]).toMatchObject({
      type: 'callout',
      attrs: { kind: 'warning' },
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('reads an empty callout, and any case of the kind', () => {
    const doc = pageFrom('> [!tip]');
    expect(editorJson(doc).content[0]).toMatchObject({
      type: 'callout',
      attrs: { kind: 'tip' },
    });
    expect(toMarkdown(doc)).toBe('> [!TIP]');
  });

  it('keeps a quote that only looks like a callout a quote', () => {
    const markdown = '> \\[!NOTE\\] is how alerts start';
    const doc = pageFrom(markdown);
    expect((editorJson(doc).content[0] as { type: string }).type).toBe(
      'blockquote',
    );
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('round-trips toggles as <details>', () => {
    const markdown = [
      '<details>',
      '<summary>Balance *numbers*</summary>',
      '',
      'Hidden until unfolded.',
      '',
      '```',
      '</details>',
      '```',
      '',
      '</details>',
      '',
      'After.',
    ].join('\n');
    const doc = pageFrom(markdown);
    const json = editorJson(doc);
    expect(
      json.content.map((block) => (block as { type: string }).type),
    ).toEqual(['details', 'paragraph']);
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('reads toggles with the summary on the opening line, nested, or closed after text', () => {
    const doc = pageFrom(
      [
        '<details open><summary>Outer</summary>',
        '<details>',
        '<summary>Inner</summary>',
        'deep',
        '</details>',
        'tail </details>',
      ].join('\n'),
    );
    expect(toMarkdown(doc)).toBe(
      [
        '<details>',
        '<summary>Outer</summary>',
        '',
        '<details>',
        '<summary>Inner</summary>',
        '',
        'deep',
        '',
        '</details>',
        '',
        'tail',
        '',
        '</details>',
      ].join('\n'),
    );
  });

  it('keeps links in a summary as their text', () => {
    const doc = pageFrom(
      '<details>\n<summary>See [x](ariadne:page/pg_1) < 3</summary>\n</details>',
    );
    editorJson(doc);
    expect(toMarkdown(doc)).toBe(
      '<details>\n<summary>See x < 3</summary>\n\n</details>',
    );
  });

  it('reads a toggle written on one line', () => {
    const doc = pageFrom(
      '<details><summary>Hi</summary>body</details>\n\nNext para',
    );
    expect(toMarkdown(doc)).toBe(
      '<details>\n<summary>Hi</summary>\n\nbody\n\n</details>\n\nNext para',
    );
  });

  it('reads <details> without its closing tag, or with text after it, as text', () => {
    for (const markdown of [
      '<details> is an HTML tag.\n\n# Rest of doc',
      '<details>\n<summary>Open</summary>\n\n# Rest of doc',
    ]) {
      const json = editorJson(pageFrom(markdown));
      expect(
        json.content.map((block) => (block as { type: string }).type),
      ).not.toContain('details');
      expect(json.content.at(-1)).toMatchObject({ type: 'heading' });
    }
  });

  it('keeps text that looks like toggle tags inside a toggle', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'details',
            content: [
              {
                type: 'detailsSummary',
                content: [{ type: 'text', text: 'S </summary> x' }],
              },
              {
                type: 'detailsContent',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: '</details>' }],
                  },
                  {
                    type: 'paragraph',
                    content: [
                      { type: 'text', text: 'a' },
                      { type: 'hardBreak' },
                      { type: 'text', text: '</details>' },
                    ],
                  },
                  {
                    type: 'paragraph',
                    content: [
                      { type: 'text', text: 'a' },
                      { type: 'hardBreak' },
                      { type: 'text', text: '- not a list' },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '<details> tag' }],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    const again = pageFrom(markdown);
    expect(editorJson(again)).toEqual(editorJson(doc));
    expect(toMarkdown(again)).toBe(markdown);
  });

  it('escapes a paragraph that starts like a toggle', () => {
    const markdown = '\\<details> is HTML';
    const doc = pageFrom(markdown);
    expect((editorJson(doc).content[0] as { type: string }).type).toBe(
      'paragraph',
    );
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('counts table cells against the block limit', () => {
    const row = `|${' x |'.repeat(50)}`;
    const markdown = [
      row,
      `|${' - |'.repeat(50)}`,
      ...Array(60).fill(row),
    ].join('\n');
    expect(() => fromMarkdown(markdown)).toThrow(MarkdownError);
  });

  it('reads backslashes, breaks and <br> in code in table cells back as written', () => {
    const doc = new Y.Doc();
    const cell = (content: unknown[]) => ({
      type: 'tableCell',
      content: [{ type: 'paragraph', content }],
    });
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  cell([
                    { type: 'text', text: 'C:\\' },
                    { type: 'hardBreak' },
                    { type: 'text', text: 'b' },
                  ]),
                  cell([
                    {
                      type: 'text',
                      text: 'use <br> tag',
                      marks: [{ type: 'code' }],
                    },
                  ]),
                  cell([{ type: 'text', text: 'x <br> y | z' }]),
                ],
              },
            ],
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    const again = pageFrom(markdown);
    expect(editorJson(again)).toEqual(editorJson(doc));
  });

  it('does not read list items or lone pipes as tables', () => {
    const list = editorJson(pageFrom('- a|b\n- |-'));
    expect(list.content[0]).toMatchObject({ type: 'bulletList' });
    const pipes = editorJson(pageFrom('|\n|'));
    expect(pipes.content[0]).toMatchObject({ type: 'paragraph' });
  });

  it('reads an unclosed toggle or a lone pipe line quickly', () => {
    expect(
      typicalMs(() => {
        // Too many blocks once nesting stops, which is fine: it fails fast.
        expect(() =>
          fromMarkdown(`${'<details>\n'.repeat(3000)}${'| a\n'.repeat(3000)}`),
        ).toThrow(MarkdownError);
        fromMarkdown(`${'<details>\n'.repeat(30)}${'| a\n'.repeat(1000)}`);
        fromMarkdown(`|${'\\|'.repeat(50000)}\n|-|`);
      }),
    ).toBeLessThan(2000);
  });
});
