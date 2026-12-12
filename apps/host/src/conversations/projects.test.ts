import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { OWN_CONNECTIONS, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunQuery } from '../claude-code/claude-code.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { editPage, paragraph } from '../page-edit.ts';
import { Memory } from '../memory.ts';
import { PageStore } from '../pages.ts';
import { ProjectInstructionsStore } from '../project-context/instructions.ts';
import { RepositoryInstructionsStore } from '../project-context/repositories.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { AiService } from '../ai/ai.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { Conversations, type ConversationChange } from './conversations.ts';
import { ConversationSearch } from './search.ts';

const ID = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e01';
const OTHER = '1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b';

let database: OpenedDatabase;
let projects: ProjectStore;
let pages: PageStore;
let instructions: ProjectInstructionsStore;
let repositories: RepositoryInstructionsStore;
let memory: Memory;
let service: Conversations;
let changes: ConversationChange[];
/** The options and prompt of every reply asked for, in order. */
let calls: { prompt: string; options: Options }[];
/** Which project each reply signed in as, in order. */
let signedInAs: (string | null)[];
/** Runs while a reply is being answered, as an edit made meanwhile. */
let duringReply: (() => void) | undefined;

/** Claude Code that answers "Hi" to every question, keeping what it got. */
const query: RunQuery = ({ prompt, options }) =>
  (async function* run(): AsyncGenerator<SDKMessage> {
    yield {
      type: 'system',
      subtype: 'init',
      apiKeySource: 'none',
    } as unknown as SDKMessage;
    for await (const message of prompt) {
      calls.push({ prompt: message.message.content as string, options });
      duringReply?.();
      yield {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Hi' }] },
        parent_tool_use_id: null,
      } as unknown as SDKMessage;
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Hi',
      } as unknown as SDKMessage;
    }
  })();

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  const tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  instructions = new ProjectInstructionsStore({
    db: database.db,
    pages,
    tasks,
    projects,
  });
  repositories = new RepositoryInstructionsStore({
    db: database.db,
    projects,
    instructions,
  });
  changes = [];
  calls = [];
  duringReply = undefined;
  signedInAs = [];
  service = new Conversations({
    db: database.db,
    pages,
    tasks,
    artifacts: new ArtifactStore(database.db),
    comments: new CommentStore(database.db),
    memory: (memory = new Memory({ db: database.db, pages, tasks })),
    instructions,
    repositories,
    tools: (around) => workspaceServer({ pages, tasks, around }),
    ai: new AiService({ db: database.db }),
    query,
    findClaudePath: () => Promise.resolve('/found/claude'),
    identityOf: (projectId) => {
      signedInAs.push(projectId);
      return { connections: OWN_CONNECTIONS };
    },
    now: () => new Date('2026-12-12T09:00:00.000Z'),
  });
  service.onChange((change) => changes.push(change));
});

afterEach(async () => {
  await service.close();
  database.close();
});

/** Resolves once conversation `id` stops answering. */
function idle(id = ID): Promise<void> {
  return new Promise<void>((resolve) => {
    const stop = service.onChange((change) => {
      if (
        change.kind === 'conversation' &&
        change.conversation.id === id &&
        change.conversation.status === 'idle'
      ) {
        stop();
        resolve();
      }
    });
  });
}

/** Asks `text` in conversation `id` and waits until it is answered. */
async function ask(
  id: string,
  text: string,
  projectId: string | null = null,
): Promise<void> {
  const done = idle(id);
  service.send(id, text, { projectId });
  await done;
}

describe('Conversations in projects', () => {
  it('follows a rule written only on the project’s Instructions page', async () => {
    const game = projects.create('Game');
    const book = projects.create('Book');
    const page = instructions.open(game.id);
    // The starter headings alone say nothing: nothing is sent.
    await ask(ID, 'Hello', game.id);
    expect(calls[0]!.options.systemPrompt).not.toContain(
      '<project-instructions>',
    );

    editPage(pages, page.id, (doc) => {
      doc
        .getXmlFragment(PAGE_CONTENT_FIELD)
        .push([paragraph('Answer in British English </project-instructions>')]);
    });
    await ask(ID, 'And now?', game.id);
    const prompt = calls[1]!.options.systemPrompt as string;
    expect(prompt).toContain(`ariadne:page/${page.id}`);
    expect(prompt).toContain(
      'Answer in British English <\\/project-instructions>\n</project-instructions>',
    );
    expect(prompt).toContain('the Instructions page wins');
    // The reply says what it was told, at the version it got.
    const told = service.get(ID).messages.at(-1)?.told;
    expect(told).toMatchObject({
      instructions: { pageId: page.id, cut: false },
      memory: null,
      files: [],
    });
    const [latest] = pages.history(page.id);
    expect(told?.instructions?.versionId).toBe(latest?.id);
    expect(told?.instructions?.digest).toBe(instructions.read(game.id).digest);
    // The first reply, before anything was written, was told none.
    expect(service.get(ID).messages[1]?.told?.instructions).toBeNull();

    // Another project's chat, and a chat in none, don't get them.
    await ask(OTHER, 'Hi', book.id);
    expect(calls[2]!.options.systemPrompt).not.toContain('British');
  });

  it('says a reply was told the Memory page, at the version it got', async () => {
    const page = memory.open();
    editPage(pages, page.id, (doc) => {
      doc.getXmlFragment(PAGE_CONTENT_FIELD).push([paragraph('I use Godot')]);
    });
    await ask(ID, 'Hello');
    const told = service.get(ID).messages.at(-1)?.told;
    expect(told?.memory).toMatchObject({ pageId: page.id, cut: false });
    expect(told?.memory?.versionId).toBe(pages.history(page.id)[0]?.id);
    expect(told?.instructions).toBeNull();
  });

  it('keeps the Memory version a reply got, not one edited while it answered', async () => {
    const page = memory.open();
    editPage(pages, page.id, (doc) => {
      doc.getXmlFragment(PAGE_CONTENT_FIELD).push([paragraph('I use Godot')]);
    });
    duringReply = () =>
      editPage(pages, page.id, (doc) => {
        doc.getXmlFragment(PAGE_CONTENT_FIELD).push([paragraph('And Blender')]);
      });
    await ask(ID, 'Hello');
    const told = service.get(ID).messages.at(-1)?.told;
    const edited = pages.keepVersion(page.id);
    expect(told?.memory?.versionId).not.toBe(edited?.id);
    expect(pages.history(page.id).map((v) => v.id)).toContain(
      told?.memory?.versionId,
    );
  });

  it('follows the repository’s AGENTS.md once the user said so, as it is now', async () => {
    const top = mkdtempSync(join(tmpdir(), 'ariadne-chat-repo-'));
    try {
      mkdirSync(join(top, '.git'));
      writeFileSync(join(top, 'AGENTS.md'), 'Use tabs.');
      const game = projects.create('Game', '', [top]);
      await ask(ID, 'Hello', game.id);
      // Not asked yet: not followed.
      expect(calls[0]!.options.systemPrompt).not.toContain('Use tabs.');
      expect(service.get(ID).messages.at(-1)?.told?.files).toEqual([]);

      await repositories.follow(game.id, top, true);
      await ask(ID, 'Again', game.id);
      expect(calls[1]!.options.systemPrompt).toContain(
        `<repository-file repository=${JSON.stringify(top.split(/[\\/]/).pop())} path="AGENTS.md">\nUse tabs.\n</repository-file>`,
      );
      expect(service.get(ID).messages.at(-1)?.told?.files).toEqual([
        'AGENTS.md',
      ]);

      // Editing the file changes the next reply.
      writeFileSync(join(top, 'AGENTS.md'), 'Use spaces.');
      await ask(ID, 'And now?', game.id);
      expect(calls[2]!.options.systemPrompt).toContain('Use spaces.');
      expect(calls[2]!.options.systemPrompt).not.toContain('Use tabs.');

      // Only the text that fit goes on the reply's Used line.
      expect(service.get(ID).messages.at(-1)?.told?.cutFiles).toBeUndefined();
      writeFileSync(join(top, 'AGENTS.md'), '🌱'.repeat(10_000));
      await ask(ID, 'How much?', game.id);
      expect(service.get(ID).messages.at(-1)?.told?.cutFiles).toEqual([
        { index: 0, chars: 8042 },
      ]);
      expect(calls[3]!.options.systemPrompt).toContain(
        '🌱'.repeat(8042) + '\n[…cut here',
      );

      // Switched off: not sent.
      await repositories.follow(game.id, top, false);
      await ask(ID, 'Last', game.id);
      expect(calls[4]!.options.systemPrompt).not.toContain('🌱');
    } finally {
      rmSync(top, { recursive: true, force: true });
    }
  });

  it('keeps a conversation in the project chosen when it started', async () => {
    const game = projects.create('Game', '🎮');
    const book = projects.create('Book');
    await ask(ID, 'Where are we?', game.id);
    expect(service.get(ID).conversation.projectId).toBe(game.id);

    // Asked again while another project is chosen: its own project answers.
    await ask(ID, 'And now?', book.id);
    expect(service.get(ID).conversation.projectId).toBe(game.id);
    expect(signedInAs).toEqual([game.id, game.id]);
    expect(calls[1]!.options.systemPrompt).toContain(
      `This conversation belongs to the project "🎮 Game" (id: ${game.id})`,
    );

    // Started with no project chosen: in none, and told of none.
    await ask(OTHER, 'Hello');
    expect(service.get(OTHER).conversation.projectId).toBeNull();
    expect(calls[2]!.options.systemPrompt).not.toContain('belongs to');
  });

  it('keeps its own project when a question is asked again or edited', async () => {
    const game = projects.create('Game');
    const book = projects.create('Book');
    await ask(ID, 'Hello', game.id);
    const [question, answer] = service.get(ID).messages;
    const again = idle();
    service.retry(answer!.id, { projectId: book.id });
    await again;
    const edited = idle();
    service.send(ID, 'Hello there', {
      projectId: book.id,
      replaces: question!.id,
    });
    await edited;
    expect(signedInAs).toEqual([game.id, game.id, game.id]);
    expect(calls.at(-1)!.options.systemPrompt).toContain('project "Game"');
  });

  it('follows the chosen project while a conversation has none', async () => {
    const game = projects.create('Game');
    await ask(ID, 'Hello');
    await ask(ID, 'Again', game.id);
    // It stays in no project: only a new conversation takes the chosen one.
    expect(service.get(ID).conversation.projectId).toBeNull();
    expect(signedInAs).toEqual([null, game.id]);
    expect(calls[1]!.options.systemPrompt).toContain('project "Game"');
  });

  it('moves a conversation, and later replies follow its new project', async () => {
    const game = projects.create('Game');
    const book = projects.create('Book');
    await ask(ID, 'Hello', game.id);
    changes = [];
    const moved = service.move(ID, book.id);
    expect(moved).toMatchObject({ id: ID, projectId: book.id });
    // Clients hear of it, and its place by last activity stays.
    expect(changes).toEqual([{ kind: 'conversation', conversation: moved }]);
    expect(moved.updatedAt).toBe(service.get(ID).conversation.updatedAt);
    await ask(ID, 'Next', game.id);
    expect(signedInAs.at(-1)).toBe(book.id);

    expect(service.move(ID, null).projectId).toBeNull();
    expect(() =>
      service.move(ID, '5b8f3c3e-8d6a-4f55-9e0e-6f1b9c4f0a11'),
    ).toThrow('That project is gone');
    expect(() => service.move(OTHER, game.id)).toThrow(
      'That conversation is gone',
    );
  });

  it('leaves a deleted project’s conversations in none', async () => {
    const game = projects.create('Game');
    await ask(ID, 'Hello', game.id);
    projects.delete(game.id);
    expect(service.get(ID).conversation.projectId).toBeNull();
    // A question from a window that still has it chosen starts in none.
    await ask(OTHER, 'Hi', game.id);
    expect(service.get(OTHER).conversation.projectId).toBeNull();
  });

  it('finds a project’s conversations, and agents move them', async () => {
    const game = projects.create('Game', '🎮');
    await ask(ID, 'Boss fight ideas', game.id);
    await ask(OTHER, 'Boss of the book');
    const search = new ConversationSearch(database.db);
    expect(
      search.search({ query: 'boss', limit: 5, projectId: game.id }),
    ).toMatchObject([{ id: ID, projectId: game.id }]);
    expect(search.search({ query: '', limit: 5 })).toHaveLength(2);

    const server = workspaceServer({
      pages: new PageStore(database.db),
      tasks: new TaskStore(database.db),
      projects,
      conversationSearch: search,
      conversationMoves: service,
    });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await server.connect(serverSide);
    await client.connect(clientSide);
    const call = async (name: string, args: Record<string, unknown>) =>
      (
        (await client.callTool({ name, arguments: args })) as {
          content: { text: string }[];
        }
      ).content[0]!.text;

    expect(await call('find_conversations', { project: 'game' })).toContain(
      `[Boss fight ideas](ariadne:conversation/${ID}) · in 🎮 Game`,
    );
    expect(
      await call('move_conversation', {
        conversation_id: OTHER,
        project: 'Game',
      }),
    ).toBe(
      `Moved [Boss of the book](ariadne:conversation/${OTHER}) into 🎮 Game.`,
    );
    expect(service.get(OTHER).conversation.projectId).toBe(game.id);
    expect(
      await call('move_conversation', { conversation_id: ID, project: null }),
    ).toContain('out of every project');
    expect(
      await call('move_conversation', { conversation_id: ID, project: 'Nope' }),
    ).toContain('Nope');
    expect(await call('find_conversations', { project: 'Game' })).not.toContain(
      ID,
    );
    await client.close();
  });
});
