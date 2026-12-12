import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  authorLabel,
  blockLines,
  diffLines,
  foldUnchanged,
  versionDetail,
  versionTime,
} from './history.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const at = (...parts: [number, number, number, number, number]) =>
  new Date(...parts).toISOString();

describe('versionTime', () => {
  const now = new Date(2026, 11, 9, 16, 30);
  it('says today and yesterday, and the date before that', () => {
    expect(versionTime(at(2026, 11, 9, 14, 2), now, 'en-GB')).toBe(
      'Today 14:02',
    );
    expect(versionTime(at(2026, 11, 8, 9, 10), now, 'en-GB')).toBe(
      'Yesterday 09:10',
    );
    expect(versionTime(at(2026, 11, 3, 8, 0), now, 'en-GB')).toBe(
      '3 Dec 08:00',
    );
    expect(versionTime(at(2025, 11, 3, 8, 0), now, 'en-GB')).toBe(
      '3 Dec 2025 08:00',
    );
  });

  it('keeps each locale its own format', () => {
    const day = at(2026, 11, 3, 8, 0);
    expect(versionTime(day, now, 'en-GB')).toBe('3 Dec 08:00');
    expect(versionTime(day, now, 'en-US')).toMatch(/^Dec 3 /);
    expect(versionTime(day, now, 'en-GB')).toBe('3 Dec 08:00');
  });

  it('names who made a version and what a restore brought back', () => {
    expect(authorLabel('user')).toBe('You');
    expect(authorLabel('ai')).toBe('Assistant');
    expect(authorLabel('agent')).toBe('Agent');
    expect(
      versionDetail(
        {
          id: 3,
          createdAt: at(2026, 11, 9, 15, 0),
          author: 'user',
          restoredFrom: at(2026, 11, 9, 14, 2),
        },
        now,
        'en-GB',
      ),
    ).toBe('You, restored Today 14:02');
  });
});

/** Builds a page from simple block descriptions. */
function page(build: (content: Y.XmlFragment) => void): Y.Doc {
  const doc = new Y.Doc();
  build(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return doc;
}

function block(name: string, ...children: (Y.XmlElement | Y.XmlText)[]) {
  const element = new Y.XmlElement(name);
  element.insert(0, children);
  return element;
}

describe('blockLines', () => {
  it('gives one line per text block, list item and embed', () => {
    const link = new Y.XmlElement('pageLink');
    link.setAttribute('pageId', 'p1');
    link.setAttribute('title', 'Old title');
    const image = new Y.XmlElement('image');
    image.setAttribute('alt', 'Map');
    const card = new Y.XmlElement('linkCard');
    card.setAttribute('url', 'https://example.com/');
    const web = new Y.XmlElement('webEmbed');
    web.setAttribute('url', 'https://thomas.itch.io/labyrinth');
    web.setAttribute('height', 720 as unknown as string);
    const file = new Y.XmlElement('file');
    file.setAttribute('name', 'Talk.mp3');
    const bold = new Y.XmlText();
    bold.insert(0, 'Bold', { bold: true });
    bold.insert(4, ' and plain');
    const doc = page((content) =>
      content.insert(0, [
        block('heading', new Y.XmlText('Plan')),
        block('paragraph', bold),
        block('paragraph'),
        block(
          'bulletList',
          block('listItem', block('paragraph', new Y.XmlText('One'))),
          block('listItem', block('paragraph', new Y.XmlText('See '), link)),
        ),
        image,
        card,
        web,
        file,
      ]),
    );
    expect(
      blockLines(doc, (id) => (id === 'p1' ? 'Roadmap' : undefined)),
    ).toEqual([
      'Plan',
      'Bold and plain',
      'One',
      'See ↗ Roadmap',
      '[Image: Map]',
      '[Link: https://example.com/]',
      '[Web page: https://thomas.itch.io/labyrinth, 720 px]',
      '[File: Talk.mp3]',
    ]);
  });
});

describe('diffLines', () => {
  it('marks removed and added lines in order', () => {
    expect(diffLines(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e'])).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'added', text: 'x' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: 'd' },
      { kind: 'added', text: 'e' },
    ]);
  });

  it('handles empty sides and repeated lines', () => {
    expect(diffLines([], ['a'])).toEqual([{ kind: 'added', text: 'a' }]);
    expect(diffLines(['a'], [])).toEqual([{ kind: 'removed', text: 'a' }]);
    expect(diffLines(['x', 'x', 'y'], ['x', 'y', 'x'])).toEqual([
      { kind: 'same', text: 'x' },
      { kind: 'removed', text: 'x' },
      { kind: 'same', text: 'y' },
      { kind: 'added', text: 'x' },
    ]);
  });

  it('stays quick on a long page with a change in the middle', () => {
    const before = Array.from({ length: 5000 }, (_, i) => `Line ${i}`);
    const after = [...before];
    after[2500] = 'Changed';
    const lines = diffLines(before, after);
    expect(typicalMs(() => diffLines(before, after))).toBeLessThan(500);
    expect(lines.filter((l) => l.kind !== 'same')).toEqual([
      { kind: 'removed', text: 'Line 2500' },
      { kind: 'added', text: 'Changed' },
    ]);
  });
});

describe('foldUnchanged', () => {
  it('folds long unchanged runs and keeps context around changes', () => {
    const same = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        kind: 'same' as const,
        text: `s${i}`,
      }));
    const shown = foldUnchanged([
      ...same(10),
      { kind: 'added', text: 'new' },
      ...same(3),
    ]);
    expect(shown).toEqual([
      { kind: 'folded', count: 8 },
      { kind: 'same', text: 's8' },
      { kind: 'same', text: 's9' },
      { kind: 'added', text: 'new' },
      { kind: 'same', text: 's0' },
      { kind: 'same', text: 's1' },
      { kind: 'same', text: 's2' },
    ]);
  });
});
