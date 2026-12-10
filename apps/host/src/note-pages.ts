import type { Page, StarterTemplateId, TemplateRef } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { workspaceMeta } from './db/schema.ts';
import type { PageStore } from './pages.ts';

const fold = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The user's own template titled `title` (case and spaces aside) if there
 * is one, else the starter: how daily and meeting notes pick theirs.
 */
export function noteTemplate(
  all: readonly Page[],
  title: string,
  starter: StarterTemplateId,
): TemplateRef {
  const own = all.find(
    (page) => page.isTemplate && fold(page.title) === fold(title),
  );
  return own ? { kind: 'page', id: own.id } : { kind: 'starter', id: starter };
}

/**
 * The top-level page a kind of note goes under, remembered under `key`, and
 * made again with `title` if it was deleted.
 */
export function notesParent(
  { db, pages }: { db: WorkspaceDb; pages: PageStore },
  all: readonly Page[],
  { key, title }: { key: string; title: string },
): string {
  const stored = db
    .select({ value: workspaceMeta.value })
    .from(workspaceMeta)
    .where(eq(workspaceMeta.key, key))
    .get();
  if (stored && all.some((page) => page.id === stored.value)) {
    return stored.value;
  }
  const parent = pages.create(null, title);
  db.insert(workspaceMeta)
    .values({ key, value: parent.id })
    .onConflictDoUpdate({
      target: workspaceMeta.key,
      set: { value: parent.id },
    })
    .run();
  return parent.id;
}
