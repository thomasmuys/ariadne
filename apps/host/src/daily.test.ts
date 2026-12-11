import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { DailyNotes } from './daily.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { fromMarkdown } from './markdown/parse.ts';
import { toMarkdown } from './markdown/write.ts';
import { PageStore, type PageChange } from './pages.ts';
import { TaskStore } from './tasks/store.ts';
import { TemplateService } from './templates.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let daily: DailyNotes;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  daily = new DailyNotes(
    database.db,
    pages,
    tasks,
    new TemplateService(database.db, pages, tasks),
  );
});
afterEach(() => database.close());

function markdownOf(id: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const markdown = toMarkdown(doc);
  doc.destroy();
  return markdown;
}

function write(id: string, markdown: string): void {
  const doc = new Y.Doc();
  doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, fromMarkdown(markdown));
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc));
  doc.destroy();
}

describe('daily notes', () => {
  it('makes a note from the starter under a Daily notes page', () => {
    const { page, created } = daily.open('2026-12-09', 'Wednesday 9 December');
    expect(created).toBe(true);
    expect(page.title).toBe('Wednesday 9 December');
    const parent = pages.list().find((p) => p.id === page.parentId);
    expect(parent?.title).toBe('Daily notes');
    expect(parent?.parentId).toBeNull();
    expect(markdownOf(page.id)).toContain('## Plan');
    expect(daily.list()).toEqual([{ date: '2026-12-09', pageId: page.id }]);
  });

  it('opens the same note again instead of making another', () => {
    const first = daily.open('2026-12-09', 'Today');
    const again = daily.open('2026-12-09', 'Other title');
    expect(again).toEqual({ page: first.page, created: false });
    expect(pages.list()).toHaveLength(2);
  });

  it('puts the newest note at the top of Daily notes', () => {
    const older = daily.open('2026-12-08', 'Tuesday').page;
    const newer = daily.open('2026-12-09', 'Wednesday').page;
    const byId = new Map(pages.list().map((p) => [p.id, p]));
    const position = (id: string) => byId.get(id)?.position ?? NaN;
    expect(position(newer.id)).toBeLessThan(position(older.id));
    expect(byId.get(older.id)?.parentId).toBe(newer.parentId);
    expect(daily.list().map((n) => n.date)).toEqual([
      '2026-12-08',
      '2026-12-09',
    ]);
  });

  it('keeps notes in date order when an older day is made later', () => {
    const newest = daily.open('2026-12-09', 'Wednesday').page;
    const oldest = daily.open('2026-12-01', 'Tuesday').page;
    const middle = daily.open('2026-12-05', 'Saturday').page;
    const other = pages.create(newest.parentId, 'Ideas');
    const children = pages
      .list()
      .filter((p) => p.parentId === newest.parentId)
      .sort((a, b) => a.position - b.position)
      .map((p) => p.id);
    expect(children).toEqual([newest.id, middle.id, oldest.id, other.id]);
  });

  it("uses the user's Daily note template when there is one", () => {
    const template = pages.create(null, '  daily NOTE ');
    pages.setTemplate(template.id, true);
    write(template.id, '## Gratitude\n\n- ');
    const { page } = daily.open('2026-12-09', 'Today');
    expect(page.title).toBe('Today');
    expect(markdownOf(page.id)).toContain('## Gratitude');
    expect(markdownOf(page.id)).not.toContain('## Plan');
  });

  it('ignores a page titled Daily note that is not a template', () => {
    const plain = pages.create(null, 'Daily note');
    write(plain.id, '## Not a template');
    const { page } = daily.open('2026-12-09', 'Today');
    expect(markdownOf(page.id)).toContain('## Plan');
  });

  it('makes the day again after its note is deleted', () => {
    const first = daily.open('2026-12-09', 'Today').page;
    pages.delete(first.id);
    expect(daily.list()).toEqual([]);
    const second = daily.open('2026-12-09', 'Today');
    expect(second.created).toBe(true);
    expect(second.page.id).not.toBe(first.id);
    expect(second.page.parentId).toBe(first.parentId);
  });

  it('makes Daily notes again after it is deleted, notes and all', () => {
    const first = daily.open('2026-12-09', 'Today').page;
    pages.delete(first.parentId!);
    expect(daily.list()).toEqual([]);
    const second = daily.open('2026-12-09', 'Today').page;
    const parent = pages.list().find((p) => p.id === second.parentId);
    expect(parent?.title).toBe('Daily notes');
    expect(pages.list()).toHaveLength(2);
  });

  it('tells listeners once, after the note is committed', () => {
    const changes: PageChange[] = [];
    pages.onChange((change) => {
      changes.push(change);
      // Listeners see the note's row already there.
      expect(daily.list()).toHaveLength(1);
    });
    daily.open('2026-12-09', 'Today');
    expect(changes.filter((c) => c.kind === 'tree')).toHaveLength(1);
  });

  it('leaves nothing behind when making the note fails', () => {
    const spy = vi.spyOn(pages, 'move').mockImplementation(() => {
      throw new Error('disk full');
    });
    expect(() => daily.open('2026-12-09', 'Today')).toThrow('disk full');
    spy.mockRestore();
    expect(pages.list()).toEqual([]);
    expect(daily.list()).toEqual([]);
  });
});
