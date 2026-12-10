import { CommentMark } from '@ariadne/editor';
import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  CommentError,
  commentMarkKey,
  commentOnPassage,
  commentPassages,
  CommentStore,
  type CommentChange,
} from './comments.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { toMarkdown } from './markdown/write.ts';
import { startMcp, type RunningMcp } from './mcp.ts';
import { AGENT_ORIGIN, AI_ORIGIN } from './origins.ts';
import { EditError } from './page-edit.ts';
import { PageStore } from './pages.ts';
import { TaskStore } from './tasks/store.ts';

const schema = getSchema([StarterKit, CommentMark]);

let database: OpenedDatabase;
let pages: PageStore;
let store: CommentStore;
let changes: CommentChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  store = new CommentStore(database.db);
  changes = [];
  store.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

/** A page whose paragraphs hold `lines`, made like the editor makes it. */
function pageWith(json: unknown[]): string {
  const page = pages.create(null, 'Notes');
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(
    schema,
    { type: 'doc', content: json },
    doc.getXmlFragment(PAGE_CONTENT_FIELD),
  );
  pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return page.id;
}

const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });
const textNode = (text: string, marks?: unknown[]) => ({
  type: 'text',
  text,
  ...(marks ? { marks } : {}),
});

function loaded(id: string): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  return doc;
}

describe('CommentStore', () => {
  it('starts a thread, takes replies in order and resolves it', () => {
    const pageId = pageWith([paragraph(textNode('Ship it on Friday'))]);
    const id = randomUUID();
    const thread = store.create(pageId, id, 'Friday', 'Why Friday?');
    expect(thread).toMatchObject({
      id,
      pageId,
      quote: 'Friday',
      resolvedAt: null,
      comments: [{ id, author: 'user', body: 'Why Friday?' }],
    });

    store.reply(id, 'Because of the review.', AGENT_ORIGIN);
    store.reply(id, 'Fine by me.');
    const resolved = store.resolve(id, true);
    expect(resolved.resolvedAt).not.toBeNull();
    expect(resolved.comments.map((c) => [c.author, c.body])).toEqual([
      ['user', 'Why Friday?'],
      ['agent', 'Because of the review.'],
      ['user', 'Fine by me.'],
    ]);
    expect(changes.map((c) => c.pageId)).toEqual([
      pageId,
      pageId,
      pageId,
      pageId,
    ]);
  });

  it('reopens a resolved thread when someone replies', () => {
    const pageId = pageWith([paragraph(textNode('x'))]);
    const id = randomUUID();
    store.create(pageId, id, 'x', 'Check this');
    store.resolve(id, true);
    expect(store.reply(id, 'One more thing', AI_ORIGIN).resolvedAt).toBeNull();
  });

  it('refuses replies to replies, missing threads and taken ids', () => {
    const pageId = pageWith([paragraph(textNode('x'))]);
    const id = randomUUID();
    store.create(pageId, id, 'x', 'First');
    const reply = store.reply(id, 'Second').comments[1]!.id;
    expect(() => store.reply(reply, 'Third')).toThrow(CommentError);
    expect(() => store.resolve(reply, true)).toThrow(CommentError);
    expect(() => store.reply(randomUUID(), 'Hi')).toThrow(CommentError);
    expect(() => store.create(pageId, id, 'x', 'Again')).toThrow(CommentError);
    expect(() => store.create(randomUUID(), randomUUID(), 'x', 'Hi')).toThrow(
      CommentError,
    );
  });

  it('deletes a reply alone, or a whole thread from its first comment', () => {
    const pageId = pageWith([paragraph(textNode('x'))]);
    const id = randomUUID();
    store.create(pageId, id, 'x', 'First');
    const reply = store.reply(id, 'Second').comments[1]!.id;
    expect(store.delete(reply)).toBe(true);
    expect(store.thread(id).comments).toHaveLength(1);
    store.reply(id, 'Third');
    expect(store.delete(id)).toBe(true);
    expect(store.list(pageId)).toEqual([]);
    expect(store.delete(id)).toBe(false);
  });

  it('goes with its page', () => {
    const pageId = pageWith([paragraph(textNode('x'))]);
    store.create(pageId, randomUUID(), 'x', 'First');
    pages.delete(pageId);
    expect(store.all()).toEqual([]);
  });
});

describe('comment marks', () => {
  it('uses the key the editor uses, so the editor reads host marks', () => {
    const threadId = randomUUID();
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          paragraph(
            textNode('see ', []),
            textNode('here', [{ type: 'comment', attrs: { threadId } }]),
          ),
        ],
      },
      fragment,
    );
    const run = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const keys = (run.toDelta() as { attributes?: object }[]).flatMap((op) =>
      Object.keys(op.attributes ?? {}),
    );
    expect(keys).toEqual([commentMarkKey(threadId)]);
    expect(commentPassages(doc)).toEqual(new Map([[threadId, 'here']]));
  });

  it('lets an agent comment on a passage the editor then shows', () => {
    const pageId = pageWith([
      paragraph(textNode('Ship '), textNode('on Friday', [{ type: 'bold' }])),
    ]);
    const thread = commentOnPassage(
      pages,
      store,
      pageId,
      'Ship on',
      'Is Friday safe?',
      AGENT_ORIGIN,
    );
    expect(thread.comments[0]!.author).toBe('agent');
    const doc = loaded(pageId);
    expect(commentPassages(doc).get(thread.id)).toBe('Ship on');
    const node = yXmlFragmentToProseMirrorRootNode(
      doc.getXmlFragment(PAGE_CONTENT_FIELD),
      schema,
    );
    const marked: string[] = [];
    node.descendants((child) => {
      if (child.marks.some((mark) => mark.attrs.threadId === thread.id))
        marked.push(child.text ?? '');
    });
    expect(marked).toEqual(['Ship ', 'on']);
    // Markdown has no comments, and the split runs read as one again.
    expect(toMarkdown(doc)).toBe('Ship **on Friday**');
  });

  it('leaves no thread when the passage is not there exactly once', () => {
    const pageId = pageWith([paragraph(textNode('a a'))]);
    expect(() =>
      commentOnPassage(pages, store, pageId, 'b', 'Hi', AGENT_ORIGIN),
    ).toThrow(EditError);
    expect(() =>
      commentOnPassage(pages, store, pageId, 'a', 'Hi', AGENT_ORIGIN),
    ).toThrow(EditError);
    expect(store.list(pageId)).toEqual([]);
  });

  it('takes the mark back off when the thread cannot be stored', () => {
    const pageId = pageWith([paragraph(textNode('one two'))]);
    const failing = Object.create(store) as CommentStore;
    failing.create = () => {
      throw new CommentError('No room');
    };
    expect(() =>
      commentOnPassage(pages, failing, pageId, 'two', 'Hi', AGENT_ORIGIN),
    ).toThrow('No room');
    expect(commentPassages(loaded(pageId)).size).toBe(0);
  });

  it('keeps overlapping passages apart', () => {
    const pageId = pageWith([paragraph(textNode('one two three'))]);
    const a = commentOnPassage(pages, store, pageId, 'one two', 'A', AI_ORIGIN);
    const b = commentOnPassage(
      pages,
      store,
      pageId,
      'two three',
      'B',
      AI_ORIGIN,
    );
    const passages = commentPassages(loaded(pageId));
    expect(passages.get(a.id)).toBe('one two');
    expect(passages.get(b.id)).toBe('two three');
  });
});

describe('comment tools for agents', () => {
  let tasks: TaskStore;
  let mcp: RunningMcp;
  let client: Client;
  const TOKEN = 'a'.repeat(43);

  beforeEach(async () => {
    tasks = new TaskStore(database.db);
    mcp = await startMcp({
      pages,
      tasks,
      comments: store,
      token: TOKEN,
      port: 0,
    });
    client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(mcp.url), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      }),
    );
  });
  afterEach(async () => {
    await client.close();
    await mcp.close();
  });

  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { text: result.content[0]?.text ?? '', isError: !!result.isError };
  }

  it('reads a note the user left, answers it and sees it resolved', async () => {
    const pageId = pageWith([paragraph(textNode('Enemies spawn in waves'))]);
    const id = randomUUID();
    store.create(pageId, id, 'spawn in waves', 'Agent: how many waves?');

    const page = await call('read_page', { id: pageId });
    expect(page.text).toContain('One open comment thread is on this page');

    const listed = await call('list_comments');
    expect(listed.text).toContain(`## Thread ${id}`);
    expect(listed.text).toContain('Page: Notes');
    // No mark yet: the stored quote, said to be gone.
    expect(listed.text).toContain('“spawn in waves” (no longer on the page)');
    expect(listed.text).toContain('- User, ');
    expect(listed.text).toContain('Agent: how many waves?');

    expect(
      (await call('reply_to_comment', { thread_id: id, body: 'Three.' }))
        .isError,
    ).toBe(false);
    expect(store.thread(id).comments.at(-1)).toMatchObject({
      author: 'agent',
      body: 'Three.',
    });

    store.resolve(id, true);
    expect((await call('list_comments')).text).toBe(
      'There are no open comments.',
    );
    const all = await call('list_comments', {
      page_id: pageId,
      include_resolved: true,
    });
    expect(all.text).toContain('(resolved)');
  });

  it('comments on a passage and reports what it cannot find', async () => {
    const pageId = pageWith([paragraph(textNode('Enemies spawn in waves'))]);
    const added = await call('add_comment', {
      page_id: pageId,
      quote: 'in waves',
      body: 'Consider a boss wave.',
    });
    expect(added.isError).toBe(false);
    const listed = await call('list_comments', { page_id: pageId });
    expect(listed.text).toContain('On: “in waves”');
    expect(listed.text).toContain('- Agent, ');

    const missing = await call('add_comment', {
      page_id: pageId,
      quote: 'dragons',
      body: 'Hi',
    });
    expect(missing).toMatchObject({ isError: true });
    expect(missing.text).toContain('not on the page');
    const wrong = await call('reply_to_comment', {
      thread_id: randomUUID(),
      body: 'Hi',
    });
    expect(wrong).toMatchObject({ isError: true });
    const blank = await call('reply_to_comment', {
      thread_id: randomUUID(),
      body: '   ',
    });
    expect(blank.isError).toBe(true);
  });
});
