import {
  MAX_PROJECT_MEMORY_CHARS,
  PAGE_CONTENT_FIELD,
  PROJECT_MEMORY_TITLE,
  type HostEvent,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { editPage, paragraph } from '../page-edit.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { projectMemoryFeature } from './memory-rpc.ts';
import { PROJECT_MEMORY_INTRO } from './memory.ts';

let database: OpenedDatabase;
let workspace: Workspace;

beforeEach(() => {
  database = openDatabase(':memory:');
  workspace = openWorkspace(database.db, {});
});
afterEach(() => database.close());

function write(id: string, text: string): void {
  editPage(workspace.pages, id, (doc) => {
    doc.getXmlFragment(PAGE_CONTENT_FIELD).push([paragraph(text)]);
  });
}

const textOf = (id: string) =>
  storedMarkdown(workspace.pages.load(id), workspace).trim();

const titles = (projectId: string) =>
  workspace.pages
    .list()
    .filter((page) => page.projectId === projectId && page.parentId === null)
    .sort((a, b) => a.position - b.position)
    .map((page) => page.title);

describe('a project’s memory', () => {
  it('starts on a page of the project, after its instructions, with a line saying what it is for', () => {
    const { pages, projects, instructions, projectMemory } = workspace;
    const game = projects.create('Game', '', []);
    pages.create(null, 'Design', undefined, game.id);
    expect(projectMemory.read(game.id)).toEqual({
      projectId: game.id,
      pageId: null,
      chars: 0,
      lines: 0,
      cut: false,
      usePersonal: true,
      newNotes: 0,
    });

    // With no Instructions page it goes first.
    const page = projectMemory.open(game.id);
    expect(page).toMatchObject({
      title: PROJECT_MEMORY_TITLE,
      projectId: game.id,
    });
    expect(titles(game.id)).toEqual([PROJECT_MEMORY_TITLE, 'Design']);
    expect(textOf(page.id)).toBe(PROJECT_MEMORY_INTRO);
    expect(projectMemory.open(game.id).id).toBe(page.id);
    // The starting line is not memory: nothing is sent yet.
    expect(projectMemory.read(game.id)).toMatchObject({
      pageId: page.id,
      chars: 0,
      lines: 0,
    });
    expect(projectMemory.forPrompt(game.id).project).toBeUndefined();

    // Another project's goes after its Instructions page.
    const book = projects.create('Book', '', []);
    pages.create(null, 'Chapters', undefined, book.id);
    instructions.open(book.id);
    projectMemory.open(book.id);
    expect(titles(book.id)).toEqual(['Instructions', 'Memory', 'Chapters']);
    expect(projectMemory.projectOfPage(page.id)).toBe(game.id);
  });

  it('adds what the user remembers to its end, and counts its lines', () => {
    const { projects, projectMemory, pages } = workspace;
    const game = projects.create('Game', '', []);
    // Made on the first one.
    const first = projectMemory.add(game.id, '  Tests need\n xvfb-run ');
    const second = projectMemory.add(game.id, 'Ship on Fridays');
    expect(second.pageId).toBe(first.pageId);
    expect(textOf(first.pageId)).toBe(
      `${PROJECT_MEMORY_INTRO}\n\n- Tests need xvfb-run\n- Ship on Fridays`,
    );
    expect(projectMemory.read(game.id)).toMatchObject({
      lines: 2,
      chars: '- Tests need xvfb-run\n- Ship on Fridays'.length,
      cut: false,
    });

    // In the trash, there is none; opening makes a new one.
    pages.delete(first.pageId);
    expect(projectMemory.read(game.id).pageId).toBeNull();
    expect(projectMemory.forPrompt(game.id).project).toBeUndefined();
    expect(projectMemory.open(game.id).id).not.toBe(first.pageId);
  });

  it('cuts a long page for prompts and says so', () => {
    const { projects, projectMemory } = workspace;
    const game = projects.create('Game', '', []);
    const page = projectMemory.open(game.id);
    write(page.id, 'x'.repeat(MAX_PROJECT_MEMORY_CHARS + 10));
    expect(projectMemory.read(game.id).cut).toBe(true);
    const prompt = projectMemory.forPrompt(game.id).project!;
    expect(prompt.told).toMatchObject({
      pageId: page.id,
      cut: true,
      chars: MAX_PROJECT_MEMORY_CHARS + 10,
    });
    expect(prompt.text).toContain('read_page reads the rest');
    expect(prompt.text).toContain(`${'x'.repeat(10)}…\n</project-memory>`);
  });

  it('gives a project’s chats and runs the user’s own page unless switched off', () => {
    const { projects, projectMemory, memory } = workspace;
    const game = projects.create('Game', '', []);
    expect(projectMemory.forPrompt(game.id).personal).toBeUndefined();
    memory.add('Likes short answers');
    expect(projectMemory.forPrompt(game.id).personal?.text).toContain(
      'Likes short answers',
    );
    expect(projectMemory.forPrompt(null).personal?.told.pageId).toBe(
      memory.page()?.id,
    );
    expect(projectMemory.setUsePersonal(game.id, false).usePersonal).toBe(
      false,
    );
    expect(projectMemory.forPrompt(game.id).personal).toBeUndefined();
    // Outside a project it is always sent.
    expect(projectMemory.forPrompt(null).personal).toBeDefined();
  });
});

describe('the memory feature', () => {
  it('remembers text with Undo, tells every window, and refuses an archived project', async () => {
    const events: HostEvent[] = [];
    const feature = projectMemoryFeature(
      { workspace, clients: { broadcast: (event) => events.push(event) } },
      { tellAfterMs: 5 },
    );
    const call = <M extends keyof typeof feature.handlers>(
      method: M,
      params: Parameters<(typeof feature.handlers)[M]>[0],
    ) =>
      (feature.handlers[method] as (p: unknown, c: unknown) => unknown)(
        params,
        undefined,
      );
    const { projects, pages, projectMemory } = workspace;
    const game = projects.create('Game', '', []);

    const saved = (await call('projects.remember', {
      projectId: game.id,
      text: 'Tests need xvfb-run',
    })) as { pageId: string; undo: string; memory: { lines: number } };
    expect(saved.memory.lines).toBe(1);
    expect(events.at(-1)).toEqual({
      type: 'event',
      event: 'projects.memory',
      data: projectMemory.read(game.id),
    });
    pages.applyUpdate(saved.pageId, Buffer.from(saved.undo, 'base64'));
    expect(textOf(saved.pageId)).toBe(PROJECT_MEMORY_INTRO);

    // An edit is told once per pause.
    events.length = 0;
    write(saved.pageId, 'One');
    write(saved.pageId, 'Two');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(events).toEqual([
      {
        type: 'event',
        event: 'projects.memory',
        data: projectMemory.read(game.id),
      },
    ]);

    const off = await call('projects.useMyMemory', {
      projectId: game.id,
      use: false,
    });
    expect(off).toMatchObject({ usePersonal: false });
    expect(events.at(-1)).toMatchObject({ data: { usePersonal: false } });

    projects.update(game.id, { archived: true });
    expect(() =>
      call('projects.remember', { projectId: game.id, text: 'More' }),
    ).toThrow(/Restore the project/);
    expect(() =>
      call('projects.remember', { projectId: game.id, text: '   ' }),
    ).toThrow();
    await feature.close?.();
  });
});
