import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

/*
 * Tables of the search-by-meaning index. `schema.ts` exports them with the
 * rest.
 */

/**
 * Pages and tasks indexed for search by meaning, with what their text was
 * when they were embedded, so unchanged ones are skipped. `kind` is `page` or
 * `task`; rows for deleted items are removed by the index on its next pass.
 */
export const semanticItems = sqliteTable(
  'semantic_items',
  {
    kind: text('kind', { enum: ['page', 'task'] }).notNull(),
    itemId: text('item_id').notNull(),
    /** Title when last checked, to notice renames without reading the text. */
    title: text('title').notNull(),
    /** Hash of the embedded title and text. */
    hash: text('hash').notNull(),
    /**
     * Set by triggers when the item's document is written, cleared once the
     * index has read it, so a start re-reads only what changed. A migration
     * that rebuilds `page_docs` or `task_docs` must make the triggers of
     * `0048_semantic_stale.sql` again, and those of `0053_task_search_bodies.sql`
     * for `task_docs`.
     */
    stale: integer('stale', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [primaryKey({ columns: [table.kind, table.itemId] })],
);

/**
 * Passages of each indexed item. A chunk's id is the rowid of its vector in
 * the `semantic_vectors` sqlite-vec table, which the host creates at startup
 * because it needs the extension loaded.
 */
export const semanticChunks = sqliteTable(
  'semantic_chunks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind', { enum: ['page', 'task'] }).notNull(),
    itemId: text('item_id').notNull(),
    text: text('text').notNull(),
  },
  (table) => [index('semantic_chunks_item').on(table.kind, table.itemId)],
);
