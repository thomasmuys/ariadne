import { describe, expect, it } from 'vitest';
import { linkTarget, parseInline, parseMarkdown } from './markdown.ts';
import { typicalMs } from '../../../../../../test-fixtures/timing.ts';

const PAGE = '0d6f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';

describe('parseMarkdown', () => {
  it('reads paragraphs, headings, lists and code', () => {
    expect(
      parseMarkdown(
        '## Inventory\nYou chose\na grid.\n\n- one\n- two\n1. first\n```\nx = 1\n```',
      ),
    ).toEqual([
      { kind: 'heading', inlines: [{ kind: 'text', text: 'Inventory' }] },
      {
        kind: 'paragraph',
        inlines: [{ kind: 'text', text: 'You chose a grid.' }],
      },
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ kind: 'text', text: 'one' }],
          [{ kind: 'text', text: 'two' }],
        ],
      },
      {
        kind: 'list',
        ordered: true,
        items: [[{ kind: 'text', text: 'first' }]],
      },
      { kind: 'code', text: 'x = 1' },
    ]);
  });

  it('keeps an unclosed code block to the end', () => {
    expect(parseMarkdown('```\nopen')).toEqual([
      { kind: 'code', text: 'open' },
    ]);
  });
});

describe('parseInline', () => {
  it('reads bold, italics, code and links to pages', () => {
    expect(
      parseInline(
        `A **grid**, *maybe* \`code\` and [Inventory](ariadne:page/${PAGE}).`,
      ),
    ).toEqual([
      { kind: 'text', text: 'A ' },
      { kind: 'strong', text: 'grid' },
      { kind: 'text', text: ', ' },
      { kind: 'em', text: 'maybe' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'code' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'Inventory', target: { kind: 'page', id: PAGE } },
      { kind: 'text', text: '.' },
    ]);
  });

  it('shows links it cannot open as their text', () => {
    expect(parseInline('[run](javascript:alert(1))')).toEqual([
      { kind: 'text', text: 'run' },
      { kind: 'text', text: ')' },
    ]);
  });

  it('leaves unmatched markers as they are', () => {
    expect(parseInline('2 * 3 and a [ bracket and `tick')).toEqual([
      { kind: 'text', text: '2 * 3 and a [ bracket and `tick' },
    ]);
  });

  it('reads a long run of openers quickly', () => {
    const text = '['.repeat(50_000) + '`'.repeat(1) + '*'.repeat(50_000);
    expect(
      typicalMs(() => {
        parseInline(text);
      }),
    ).toBeLessThan(500);
  });
});

describe('linkTarget', () => {
  it('opens projects, tasks, pages, conversations, artifacts and web links only', () => {
    expect(linkTarget(`ariadne:project/${PAGE}`)).toEqual({
      kind: 'project',
      id: PAGE,
    });
    expect(linkTarget(`ariadne:task/${PAGE}`)).toEqual({
      kind: 'task',
      id: PAGE,
    });
    expect(linkTarget(`ariadne:conversation/${PAGE}`)).toEqual({
      kind: 'conversation',
      id: PAGE,
    });
    expect(linkTarget(`ariadne:artifact/${PAGE}`)).toEqual({
      kind: 'artifact',
      id: PAGE,
    });
    expect(linkTarget('https://example.com/a')).toEqual({
      kind: 'web',
      url: 'https://example.com/a',
    });
    expect(linkTarget('file:///etc/passwd')).toBeUndefined();
    expect(linkTarget('ariadne:page/not-an-id')).toBeUndefined();
  });
});
