import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { toMarkdown } from '../markdown/write.ts';
import { PageStore } from '../pages.ts';
import { saveAnswer } from './save-answer.ts';
import { ConversationStore } from './store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let store: ConversationStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  store = new ConversationStore(database.db, () => new Date());
});
afterEach(() => database.close());

const CONVERSATION = '00000000-0000-4000-8000-00000000000c';

/** A conversation with a question and its answer; the answer's id. */
function answered(text: string): { question: number; answer: number } {
  store.create(CONVERSATION, 'Rope [knots]');
  const message = (role: 'user' | 'assistant', words: string) =>
    store.append(CONVERSATION, {
      role,
      text: words,
      reads: [],
      changes: [],
      memory: [],
      error: null,
    }).id;
  return {
    question: message('user', 'Which knot?'),
    answer: message('assistant', text),
  };
}

function markdownOf(id: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  return toMarkdown(doc, { conversationOf: (at) => store.find(at)?.title });
}

describe('saveAnswer', () => {
  it('adds the answer under a link to its conversation, and undoes that', () => {
    const page = pages.create(null, 'Knots');
    pages.applyUpdate(page.id, firstParagraph('Notes so far.'));
    const { answer } = answered(
      'A **bowline** holds a loop.\n\n- Tie it twice',
    );
    const { undo } = saveAnswer(
      { store, pages },
      { answerId: answer, pageId: page.id },
    );
    expect(markdownOf(page.id)).toBe(
      [
        'Notes so far.',
        '',
        `From [Rope \\[knots\\]](ariadne:conversation/${CONVERSATION})`,
        '',
        'A **bowline** holds a loop.',
        '',
        '- Tie it twice',
      ].join('\n'),
    );
    pages.applyUpdate(page.id, Buffer.from(undo, 'base64'));
    expect(markdownOf(page.id)).toBe('Notes so far.');
  });

  it('refuses a question, an empty answer and a missing page', () => {
    const { question } = answered('');
    const page = pages.create(null, 'Knots');
    const save = (answerId: number, pageId = page.id) =>
      saveAnswer({ store, pages }, { answerId, pageId });
    expect(() => save(question)).toThrow('no text to save');
    expect(() => save(question + 1)).toThrow('no text to save');
    expect(() => save(999)).toThrow('That conversation is gone');
    store.delete(CONVERSATION);
    const { answer } = answered('A reef knot.');
    expect(() => save(answer, '00000000-0000-4000-8000-0000000000ff')).toThrow(
      'not found',
    );
  });
});

/** An update that puts one paragraph of `text` into an empty page. */
function firstParagraph(text: string): Uint8Array {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [paragraph]);
  return Y.encodeStateAsUpdate(doc);
}
