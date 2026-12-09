import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { addText, EditError, replaceText } from './page-edit.ts';
import { pageText } from './search.ts';

function page(...runs: (string | [string, Record<string, unknown>][])[]) {
  const doc = new Y.Doc();
  const content = doc.getXmlFragment('content');
  for (const run of runs) {
    const p = new Y.XmlElement('paragraph');
    const text = new Y.XmlText();
    p.insert(0, [text]);
    content.push([p]);
    if (typeof run === 'string') text.insert(0, run);
    else
      for (const [piece, attributes] of run)
        text.insert(text.length, piece, attributes);
  }
  return doc;
}

describe('addText', () => {
  it('adds each line as a paragraph at the start or end', () => {
    const doc = page('Middle');
    expect(addText(doc, 'One\n\nTwo', 'end')).toBe(2);
    addText(doc, 'Zero', 'start');
    expect(pageText(doc)).toBe('Zero\nMiddle\nOne\nTwo');
  });

  it('refuses empty text', () => {
    expect(() => addText(page(), ' \n ', 'end')).toThrow(EditError);
  });
});

describe('replaceText', () => {
  it('replaces one exact match and keeps its formatting', () => {
    const doc = page([
      ['We ship on ', {}],
      ['Friday', { bold: {} }],
      [' at noon.', {}],
    ]);
    replaceText(doc, 'Friday', 'Monday\nmorning');
    expect(pageText(doc)).toBe('We ship on Monday morning at noon.');
    const run = doc.getXmlFragment('content').get(0) as Y.XmlElement;
    expect((run.get(0) as Y.XmlText).toDelta()).toEqual([
      { insert: 'We ship on ' },
      { insert: 'Monday morning', attributes: { bold: {} } },
      { insert: ' at noon.' },
    ]);
  });

  it('asks for more context when text is missing or appears twice', () => {
    const doc = page('Ship it.', 'Ship it.');
    expect(() => replaceText(doc, 'Launch', 'x')).toThrow(/not on the page/);
    expect(() => replaceText(doc, 'Ship it.', 'x')).toThrow(
      /appears more than once/,
    );
  });

  it('keeps line breaks inside code blocks', () => {
    const doc = new Y.Doc();
    const code = new Y.XmlElement('codeBlock');
    code.insert(0, [new Y.XmlText('a()\nb()')]);
    doc.getXmlFragment('content').push([code]);
    replaceText(doc, 'a()\nb()', 'x()\ny()');
    expect(
      ((code.get(0) as Y.XmlText).toDelta() as { insert: string }[])[0]?.insert,
    ).toBe('x()\ny()');
  });

  it('removes text when the replacement is empty', () => {
    const doc = page('Keep this. Drop this.');
    replaceText(doc, ' Drop this.', '');
    expect(pageText(doc)).toBe('Keep this.');
  });
});
