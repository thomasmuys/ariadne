import type { PassageGroup } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore, type PageChange } from '../pages.ts';
import { Backlinks } from './backlinks.ts';

let database: OpenedDatabase;
let pages: PageStore;
let backlinks: Backlinks;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  backlinks = new Backlinks(database.db, pages);
});
afterEach(() => database.close());

type Piece = string | { link: string } | { text: string; bold?: boolean };

/**
 * A block of text and page-link chips, the way the editor stores it: text
 * between two chips is one run, its formatting as attributes.
 */
function block(name: string, ...pieces: Piece[]): Y.XmlElement {
  const element = new Y.XmlElement(name);
  const children: (Y.XmlText | Y.XmlElement)[] = [];
  const runs: { text: Y.XmlText; spans: { words: string; bold: boolean }[] }[] =
    [];
  for (const piece of pieces) {
    if (typeof piece === 'object' && 'link' in piece) {
      const link = new Y.XmlElement('pageLink');
      link.setAttribute('pageId', piece.link);
      link.setAttribute('title', 'stale');
      children.push(link);
      continue;
    }
    const span =
      typeof piece === 'string'
        ? { words: piece, bold: false }
        : { words: piece.text, bold: !!piece.bold };
    const last = children.at(-1);
    if (last instanceof Y.XmlText) {
      runs.at(-1)!.spans.push(span);
    } else {
      const text = new Y.XmlText();
      children.push(text);
      runs.push({ text, spans: [span] });
    }
  }
  element.insert(0, children);
  // Not in a document yet: the run's length still reads 0.
  for (const { text, spans } of runs) {
    let at = 0;
    for (const { words, bold } of spans) {
      text.insert(at, words, bold ? { bold: true } : {});
      at += words.length;
    }
  }
  return element;
}

const paragraph = (...pieces: Piece[]) => block('paragraph', ...pieces);

/** Makes a page holding `blocks`. */
function page(title: string, ...blocks: Y.XmlElement[]): string {
  const { id } = pages.create(null, title);
  write(id, ...blocks);
  return id;
}

/** Replaces page `id`'s content with `blocks`. */
function write(id: string, ...blocks: Y.XmlElement[]): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const before = Y.encodeStateVector(doc);
  const content = doc.getXmlFragment('content');
  doc.transact(() => {
    content.delete(0, content.length);
    content.insert(0, blocks);
  });
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
}

/** A passage's words, the match in [brackets], chips as {title}. */
function words(groups: PassageGroup[]): string[][] {
  return groups.map((group) =>
    group.passages.map((passage) => {
      const shown = passage.parts
        .map((part) => {
          const text = part.pageId ? `{${part.text}}` : part.text;
          return part.match ? `[${text}]` : text;
        })
        .join('');
      return `${passage.cutBefore ? '…' : ''}${shown}${passage.cutAfter ? '…' : ''}@${passage.at}`;
    }),
  );
}

/** Page `id`'s blocks as text, chips as {pageId}. */
function content(id: string): string[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const lines = doc
    .getXmlFragment('content')
    .toArray()
    .map((node) =>
      (node as Y.XmlElement)
        .toArray()
        .map((child) =>
          child instanceof Y.XmlText
            ? (child.toDelta() as { insert: string; attributes?: object }[])
                .map((op) =>
                  op.attributes ? `<b>${op.insert}</b>` : op.insert,
                )
                .join('')
            : `{${String((child as Y.XmlElement).getAttribute('pageId'))}}`,
        )
        .join('|'),
    );
  doc.destroy();
  return lines;
}

describe('Linked from', () => {
  it('shows the sentence around each link, the link marked', () => {
    const target = page('Combat');
    const other = page('Levels');
    const source = page(
      'Design',
      paragraph(
        'Intro sentence here. The ',
        { link: target },
        ' rules use ',
        { link: other },
        ' too. Later words follow.',
      ),
      paragraph('Nothing here.'),
      block('heading', 'See ', { link: target }),
    );

    const { pages: groups, total } = backlinks.list(target, 100);
    expect(total).toBe(1);
    expect(groups[0]).toMatchObject({ id: source, title: 'Design' });
    expect(words(groups)).toEqual([
      ['The [{stale}] rules use {stale} too.@0', 'See [{stale}]@1'],
    ]);
    expect(groups[0]!.passages[0]!.parts[3]).toEqual({
      text: 'stale',
      pageId: other,
    });
  });

  it('keeps several links in one sentence together and counts them', () => {
    const target = page('Combat');
    page('Notes', paragraph({ link: target }, ' and ', { link: target }, '.'));
    expect(words(backlinks.list(target, 100).pages)).toEqual([
      ['[{stale}] and [{stale}].@0'],
    ]);
  });

  it('cuts a long block to a stretch around the link', () => {
    const target = page('Combat');
    const long = 'word '.repeat(100);
    page('Notes', paragraph(long, { link: target }, ` ${long}`));
    const [passage] = backlinks.list(target, 100).pages[0]!.passages;
    expect(passage!.cutBefore).toBe(true);
    expect(passage!.cutAfter).toBe(true);
    const length = passage!.parts.reduce(
      (sum, part) => sum + part.text.length,
      0,
    );
    expect(length).toBeLessThan(340);
    expect(passage!.parts[0]!.text.startsWith('word')).toBe(true);
  });

  it('tells of a changed passage, and not of other edits', () => {
    const target = page('Combat');
    const source = page(
      'Notes',
      paragraph('Old ', { link: target }),
      paragraph('Other.'),
    );
    const changes: PageChange[] = [];
    pages.onChange((change) => {
      if (change.kind === 'backlinks') changes.push(change);
    });

    write(source, paragraph('New ', { link: target }), paragraph('Other.'));
    expect(
      changes.map((change) => change.kind === 'backlinks' && change.ids),
    ).toEqual([[target]]);
    write(source, paragraph('New ', { link: target }), paragraph('Changed.'));
    expect(changes).toHaveLength(1);
    expect(words(backlinks.list(target, 100).pages)).toEqual([
      ['New [{stale}]@0'],
    ]);
  });

  it('keeps a passage dense with links within what one may hold', () => {
    const target = page('Combat');
    const chips: Piece[] = [];
    for (let i = 0; i < 150; i++) chips.push({ link: target }, ', ');
    page('Index', paragraph(...chips));
    const [group] = backlinks.list(target, 100).pages;
    expect(group!.passages).toHaveLength(1);
    expect(group!.passages[0]!.parts.length).toBeLessThanOrEqual(200);
    expect(group!.passages[0]!.cutAfter).toBe(true);
  });

  it('lists the first pages by title and says how many there are', () => {
    const target = page('Combat');
    for (const title of ['b', 'C', 'a'])
      page(title, paragraph({ link: target }));
    const { pages: first, total } = backlinks.list(target, 2);
    expect(first.map((group) => group.title)).toEqual(['a', 'b']);
    expect(total).toBe(3);
  });

  it('leaves out pages in the trash', () => {
    const target = page('Combat');
    const source = page('Notes', paragraph({ link: target }));
    pages.delete(source);
    expect(backlinks.list(target, 100)).toEqual({ pages: [], total: 0 });
  });
});

describe('Unlinked mentions', () => {
  it('finds whole-word mentions of the title, ignoring case', () => {
    const target = page('Combat system');
    const source = page(
      'Notes',
      paragraph('The combat   System is fun. Combat systems are not.'),
      block('codeBlock', 'combat system in code'),
      paragraph('Already ', { link: target }, ' linked; Combat System again.'),
    );
    page('Other', paragraph('Nothing about it.'));
    page('Combat system copy', paragraph('Combat system, here too.'));
    // The page's own text is no mention of itself.
    write(target, paragraph('This combat system.'));

    const { pages: groups, more } = backlinks.mentions(target);
    expect(more).toBe(false);
    expect(groups.map((group) => group.title)).toEqual([
      'Combat system copy',
      'Notes',
    ]);
    expect(words(groups)).toEqual([
      ['[Combat system], here too.@0'],
      [
        'The [combat   System] is fun.@0',
        'Already {stale} linked; [Combat System] again.@1',
      ],
    ]);
    expect(groups[1]!.id).toBe(source);
  });

  it('finds nothing for a title too short or without words', () => {
    const short = page('A');
    const marks = page('???');
    page('Notes', paragraph('A note ??? here.'));
    expect(backlinks.mentions(short).pages).toEqual([]);
    expect(backlinks.mentions(marks).pages).toEqual([]);
  });

  it('reads a title with search syntax as plain words', () => {
    const target = page('C++ "and" NOT');
    page('Notes', paragraph('We use C++ "and" NOT much.'));
    expect(words(backlinks.mentions(target).pages)).toEqual([
      ['We use [C++ "and" NOT] much.@0'],
    ]);
  });
});

describe('Link', () => {
  it('turns one mention into a link, keeping the text around it', () => {
    const target = page('Combat');
    const source = page(
      'Notes',
      paragraph('Combat first. Then combat ', { text: 'and more', bold: true }),
    );

    backlinks.link(target, source, 1, undefined);
    expect(content(source)).toEqual([
      `Combat first. Then |{${target}}| <b>and more</b>`,
    ]);
    expect(words(backlinks.list(target, 100).pages)).toEqual([
      ['Then [{Combat}] and more@0'],
    ]);
    expect(words(backlinks.mentions(target).pages)).toEqual([
      ['[Combat] first.@0'],
    ]);

    backlinks.link(target, source, 0, undefined);
    expect(content(source)).toEqual([
      `{${target}}| first. Then |{${target}}| <b>and more</b>`,
    ]);
    expect(backlinks.mentions(target).pages).toEqual([]);
  });

  it('undoes a link, joining the text again', () => {
    const target = page('Combat');
    const source = page(
      'Notes',
      paragraph('A ', { text: 'combat', bold: true }, ' plan.'),
    );
    const before = content(source);

    const undoId = backlinks.link(target, source, 0, undefined);
    expect(content(source)).toEqual([`A |{${target}}| plan.`]);
    expect(backlinks.undoLink(undoId)).toBe(true);
    expect(content(source)).toEqual(before);
    // Once only.
    expect(backlinks.undoLink(undoId)).toBe(false);
  });

  it('undoes a link that took a whole block', () => {
    const target = page('Combat');
    const source = page('Notes', paragraph('Combat'));
    const undoId = backlinks.link(target, source, 0, undefined);
    expect(content(source)).toEqual([`{${target}}`]);
    expect(backlinks.undoLink(undoId)).toBe(true);
    expect(content(source)).toEqual(['Combat']);
  });

  it('finds the link to undo after other edits, and leaves a removed one', () => {
    const target = page('Combat');
    const source = page('Notes', paragraph('Combat plan.'));
    const undoId = backlinks.link(target, source, 0, undefined);
    // Someone types before it.
    const doc = new Y.Doc();
    Y.applyUpdate(doc, pages.load(source));
    const before = Y.encodeStateVector(doc);
    const first = doc.getXmlFragment('content').get(0) as Y.XmlElement;
    first.insert(0, [new Y.XmlText('Our ')]);
    pages.applyUpdate(source, Y.encodeStateAsUpdate(doc, before));
    expect(backlinks.undoLink(undoId)).toBe(true);
    expect(content(source)).toEqual(['Our Combat plan.']);

    const again = backlinks.link(target, source, 0, undefined);
    write(source, paragraph('Gone.'));
    expect(backlinks.undoLink(again)).toBe(false);
    expect(content(source)).toEqual(['Gone.']);
  });

  it('refuses a mention that is gone, and a page linking itself', () => {
    const target = page('Combat');
    const source = page('Notes', paragraph('Combat.'));
    expect(() => backlinks.link(target, source, 3)).toThrow(/no longer there/);
    expect(() => backlinks.link(target, target, 0)).toThrow(/itself/);
  });
});

describe('Many pages', () => {
  it('lists at most 50 pages that mention a title, and says there are more', () => {
    const target = page('Combat system');
    for (let i = 0; i < 60; i++) {
      page(`Page ${i}`, paragraph(`Our combat system ${i}.`));
    }
    const { pages: groups, more } = backlinks.mentions(target);
    expect(groups).toHaveLength(50);
    expect(more).toBe(true);
  });

  it('says there are no more when the word index offers pages that only seem to', () => {
    const target = page('Combat system');
    page('Real', paragraph('Our combat system.'));
    for (let i = 0; i < 210; i++) {
      page(`Code ${i}`, block('codeBlock', 'combat system'));
    }
    expect(backlinks.mentions(target)).toMatchObject({ more: false });
    expect(backlinks.mentions(target).pages).toHaveLength(1);
  });
});
