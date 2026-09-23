import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import {
  parseItemId,
  type ItemId,
} from '../src/service/modules/content/index.ts';
import { readNeighborhood } from '../src/service/modules/relationships/index.ts';
import type { RelationshipReader } from '../src/service/modules/relationships/index.ts';
import {
  SqliteRelationshipReader,
  SqliteRelationshipWriter,
} from '../src/service/modules/relationships/infrastructure/index.ts';

const instant = '2026-09-23T10:00:00.000Z';
const limits = { maxDepth: 3, maxItems: 100, maxRelationships: 150 };
function id(number: number): ItemId {
  return parseItemId(
    `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`,
  );
}
function item(
  store: SqliteStore,
  number: number,
  type: 'note' | 'project' | 'collection' = 'note',
) {
  store.transaction((session) => {
    session.run(`INSERT INTO content_items VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      id(number),
      `Item ${String(number)}`,
      instant,
      instant,
      type,
      type === 'note' ? 2 : 1,
      type === 'note'
        ? '{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph"}]}}}'
        : '{"description":""}',
    ]);
  });
}
function query(
  store: SqliteStore,
  root: ItemId,
  visible: ReadonlySet<ItemId>,
  options = limits,
) {
  return store.readSnapshot((session) =>
    readNeighborhood(
      SqliteRelationshipReader.forAuthorizedItems(session, [...visible]),
      root,
      options,
    ),
  );
}

test('stores separate directed links and memberships with constraints and indexed reverse reads', ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  item(store, 1, 'project');
  item(store, 2);
  item(store, 3);
  item(store, 4, 'collection');
  store.transaction((session) => {
    const writer = new SqliteRelationshipWriter(session);
    writer.addLink(id(2), id(3));
    writer.addLink(id(3), id(2));
    writer.addMembership(id(1), id(2));
    writer.addMembership(id(4), id(2));
  });
  expect(
    query(store, id(2), new Set([id(1), id(2), id(3), id(4)])),
  ).toMatchObject({
    status: 'ready',
    itemIds: [id(2), id(3), id(1), id(4)],
    truncated: false,
  });
  expect(() => {
    store.transaction((session) => {
      new SqliteRelationshipWriter(session).addMembership(id(1), id(2));
    });
  }).toThrow();
  expect(() => {
    store.transaction((session) => {
      new SqliteRelationshipWriter(session).addLink(id(2), id(99));
    });
  }).toThrow();
  expect(() => {
    store.transaction((session) => {
      new SqliteRelationshipWriter(session).addMembership(id(2), id(3));
    });
  }).toThrow('Membership requires');
  expect(() => {
    store.transaction((session) => {
      new SqliteRelationshipWriter(session).addMembership(id(1), id(1));
    });
  }).toThrow();
  expect(() =>
    store.transaction((session) =>
      session.run("UPDATE content_items SET type = 'note' WHERE id = ?", [
        id(1),
      ]),
    ),
  ).toThrow('Container has memberships');
  expect(() =>
    store.transaction((session) =>
      session.run('DELETE FROM content_items WHERE id = ?', [id(2)]),
    ),
  ).toThrow();
  store.transaction((session) => {
    const writer = new SqliteRelationshipWriter(session);
    expect(writer.removeMembership(id(1), id(2))).toBe(true);
    expect(writer.removeMembership(id(1), id(2))).toBe(false);
  });
  expect(
    store.read((session) =>
      session.get('SELECT id FROM content_items WHERE id = ?', [id(2)]),
    ),
  ).toEqual({ id: id(2) });
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  expect(
    query(store, id(2), new Set([id(1), id(2), id(3), id(4)])),
  ).toMatchObject({ status: 'ready', itemIds: [id(2), id(3), id(4)] });
  store.close();
  const raw = new Database(sqlite.databasePath, { readonly: true });
  try {
    const plans: readonly (readonly [string, string])[] = [
      [
        'SELECT source_id FROM item_links WHERE target_id = ? AND source_id > ? ORDER BY source_id LIMIT 65',
        'item_links_reverse',
      ],
      [
        'SELECT target_id FROM item_links WHERE source_id = ? AND target_id > ? ORDER BY target_id LIMIT 65',
        'sqlite_autoindex_item_links_1',
      ],
      [
        'SELECT container_id FROM item_memberships WHERE member_id = ? AND container_id > ? ORDER BY container_id LIMIT 65',
        'item_memberships_reverse',
      ],
      [
        'SELECT member_id FROM item_memberships WHERE container_id = ? AND member_id > ? ORDER BY member_id LIMIT 65',
        'sqlite_autoindex_item_memberships_1',
      ],
    ];
    for (const [sql, index] of plans) {
      const plan = raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(id(2), '');
      expect(JSON.stringify(plan)).toContain(index);
      expect(JSON.stringify(plan)).not.toContain('TEMP B-TREE');
    }
  } finally {
    raw.close();
  }
});

test('pages all four directions, handles cycles, and exposes only scoped results', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  for (let number = 1; number <= 8; number += 1)
    item(store, number, number === 6 ? 'project' : 'note');
  store.transaction((session) => {
    const writer = new SqliteRelationshipWriter(session);
    writer.addLink(id(1), id(2));
    writer.addLink(id(2), id(3));
    writer.addLink(id(3), id(1));
    writer.addLink(id(4), id(1));
    writer.addMembership(id(6), id(1));
    writer.addMembership(id(6), id(5));
    writer.addLink(id(1), id(8));
  });
  const visible = new Set([id(1), id(2), id(3), id(4), id(5), id(6)]);
  const first = query(store, id(1), visible);
  expect(first).toMatchObject({
    status: 'ready',
    itemIds: [id(1), id(3), id(4), id(2), id(6), id(5)],
    truncated: false,
  });
  expect(JSON.stringify(first)).not.toContain(id(8));
  expect(query(store, id(8), visible)).toEqual({ status: 'unavailable' });
  expect(
    query(store, id(1), visible, {
      maxDepth: 0,
      maxItems: 100,
      maxRelationships: 150,
    }),
  ).toMatchObject({ status: 'ready', itemIds: [id(1)], truncated: true });
  expect(
    query(store, id(1), visible, {
      maxDepth: 3,
      maxItems: 2,
      maxRelationships: 150,
    }),
  ).toMatchObject({
    status: 'ready',
    itemIds: [id(1), id(3)],
    truncated: true,
  });
  expect(first).toEqual(query(store, id(1), visible));
  store.close();
});

test('reads a 40-item visible star within the bounded breadth budget', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  for (let number = 1; number <= 40; number += 1) item(store, number);
  store.transaction((session) => {
    const writer = new SqliteRelationshipWriter(session);
    for (let number = 2; number <= 40; number += 1)
      writer.addLink(id(1), id(number));
  });
  const result = query(
    store,
    id(1),
    new Set(Array.from({ length: 40 }, (_, index) => id(index + 1))),
    { maxDepth: 1, maxItems: 40, maxRelationships: 39 },
  );
  expect(result).toMatchObject({ status: 'ready', truncated: false });
  if (result.status !== 'ready')
    throw new Error('Expected complete neighborhood');
  expect(result.itemIds).toHaveLength(40);
  expect(result.relationships).toHaveLength(39);
  store.close();
});

test('filters hidden high-degree adjacency before paging and stops on visible truncation', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  store.transaction((session) => {
    const insert = 'INSERT INTO content_items VALUES (?, ?, ?, ?, ?, ?, ?)';
    for (let number = 1; number <= 2100; number += 1)
      session.run(insert, [
        id(number),
        `Item ${String(number)}`,
        instant,
        instant,
        'project',
        1,
        '{"description":""}',
      ]);
    const writer = new SqliteRelationshipWriter(session);
    for (let number = 2; number <= 2100; number += 1)
      writer.addLink(id(1), id(number));
  });
  item(store, 2101, 'project');
  store.readSnapshot((session) => {
    const reader = SqliteRelationshipReader.forLocalOwner(session);
    const first = reader.adjacent(id(1), null, 64);
    const second = reader.adjacent(id(1), first.nextCursor, 64);
    expect(first.entries).toHaveLength(64);
    expect(second.entries).toHaveLength(64);
    expect(
      (first.entries.at(-1)?.cursor ?? '') < (second.entries[0]?.cursor ?? ''),
    ).toBe(true);
  });
  const hidden = query(store, id(1), new Set([id(1)]));
  const isolated = query(store, id(2101), new Set([id(2101)]));
  expect(hidden).toEqual({
    status: 'ready',
    itemIds: [id(1)],
    relationships: [],
    truncated: false,
  });
  expect(isolated).toEqual({
    status: 'ready',
    itemIds: [id(2101)],
    relationships: [],
    truncated: false,
  });
  let calls = 0;
  const result = store.readSnapshot((session) => {
    const actual = SqliteRelationshipReader.forLocalOwner(session);
    const reader: RelationshipReader = {
      canReadItem(itemId) {
        return actual.canReadItem(itemId);
      },
      adjacent(itemId, after, limit) {
        calls += 1;
        return actual.adjacent(itemId, after, limit);
      },
    };
    return readNeighborhood(reader, id(1), {
      maxDepth: 1,
      maxItems: 200,
      maxRelationships: 50,
    });
  });
  expect(result).toMatchObject({ status: 'ready', truncated: true });
  if (result.status !== 'ready') throw new Error('Expected bounded result');
  expect(result.relationships).toHaveLength(50);
  expect(calls).toBe(1);
  const raw = new Database(sqlite.databasePath, { readonly: true });
  try {
    const allowed = JSON.stringify([
      id(1),
      ...Array.from({ length: 1999 }, (_, index) => id(index + 3000)),
    ]);
    const scopedPlans: readonly (readonly [string, string, string])[] = [
      [
        `SELECT source_id FROM json_each(?) AS allowed CROSS JOIN item_links AS l
         INDEXED BY sqlite_autoindex_item_links_1
         WHERE l.source_id = allowed.value AND l.target_id = ? AND allowed.value > ?
         ORDER BY source_id LIMIT ?`,
        'sqlite_autoindex_item_links_1',
        '(source_id=? AND target_id=?)',
      ],
      [
        `SELECT target_id FROM json_each(?) AS allowed CROSS JOIN item_links AS l
         INDEXED BY item_links_reverse
         WHERE l.target_id = allowed.value AND l.source_id = ? AND allowed.value > ?
         ORDER BY target_id LIMIT ?`,
        'item_links_reverse',
        '(target_id=? AND source_id=?)',
      ],
      [
        `SELECT container_id FROM json_each(?) AS allowed CROSS JOIN item_memberships AS m
         INDEXED BY sqlite_autoindex_item_memberships_1
         WHERE m.container_id = allowed.value AND m.member_id = ? AND allowed.value > ?
         ORDER BY container_id LIMIT ?`,
        'sqlite_autoindex_item_memberships_1',
        '(container_id=? AND member_id=?)',
      ],
      [
        `SELECT member_id FROM json_each(?) AS allowed CROSS JOIN item_memberships AS m
         INDEXED BY item_memberships_reverse
         WHERE m.member_id = allowed.value AND m.container_id = ? AND allowed.value > ?
         ORDER BY member_id LIMIT ?`,
        'item_memberships_reverse',
        '(member_id=? AND container_id=?)',
      ],
    ];
    for (const [sql, index, pointSeek] of scopedPlans) {
      const plan = JSON.stringify(
        raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(allowed, id(1), '', 65),
      );
      expect(plan).toContain('SCAN allowed VIRTUAL TABLE');
      expect(plan).toContain(`USING COVERING INDEX ${index}`);
      expect(plan).toContain(pointSeek);
      expect(plan).not.toMatch(/SCAN [lm] /);
    }
  } finally {
    raw.close();
  }
  store.close();
});

test('keeps a stable neighborhood snapshot across a competing WAL commit', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  for (let number = 1; number <= 67; number += 1) item(store, number);
  store.transaction((session) => {
    const writer = new SqliteRelationshipWriter(session);
    for (let number = 2; number <= 66; number += 1)
      writer.addLink(id(1), id(number));
  });
  const competing = new SqliteStore(sqlite.databasePath);
  store.readSnapshot((session) => {
    const reader = SqliteRelationshipReader.forLocalOwner(session);
    const first = reader.adjacent(id(1), null, 64);
    expect(first.nextCursor).not.toBeNull();
    competing.transaction((write) => {
      new SqliteRelationshipWriter(write).addLink(id(1), id(67));
    });
    const second = reader.adjacent(id(1), first.nextCursor, 64);
    expect(second.entries).toHaveLength(1);
    expect(second.entries[0]?.relation).toEqual({
      kind: 'link',
      sourceId: id(1),
      targetId: id(66),
    });
  });
  const after = query(
    store,
    id(1),
    new Set(Array.from({ length: 67 }, (_, index) => id(index + 1))),
    { maxDepth: 1, maxItems: 100, maxRelationships: 100 },
  );
  expect(after).toMatchObject({ status: 'ready', truncated: false });
  if (after.status !== 'ready')
    throw new Error('Expected current neighborhood');
  expect(after.relationships).toContainEqual({
    kind: 'link',
    sourceId: id(1),
    targetId: id(67),
  });
  expect(
    store.readSnapshot(
      (session) =>
        SqliteRelationshipReader.forLocalOwner(session).adjacent(
          id(1),
          null,
          64,
        ).nextCursor,
    ),
  ).not.toBeNull();
  competing.close();
  store.close();
});

test('rejects writes and lifecycle changes inside a read snapshot', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  item(store, 1);
  let queuedWrite: Promise<unknown> | undefined;
  store.readSnapshot((session) => {
    expect(
      session.get('SELECT title FROM content_items WHERE id = ?', [id(1)]),
    ).toEqual({ title: 'Item 1' });
    expect(() =>
      store.transaction((write) =>
        write.run("UPDATE content_items SET title = 'wrong' WHERE id = ?", [
          id(1),
        ]),
      ),
    ).toThrow('Nested transactions are not supported');
    queuedWrite = store.write((write) =>
      write.run("UPDATE content_items SET title = 'wrong' WHERE id = ?", [
        id(1),
      ]),
    );
    expect(() => store.checkpoint()).toThrow(
      'Cannot checkpoint an active transaction',
    );
    expect(() => store.close()).toThrow('Cannot close an active transaction');
  });
  if (!queuedWrite) throw new Error('Expected rejected write');
  await expect(queuedWrite).rejects.toThrow(
    'Nested transactions are not supported',
  );
  expect(
    store.read((session) =>
      session.get('SELECT title FROM content_items WHERE id = ?', [id(1)]),
    ),
  ).toEqual({ title: 'Item 1' });
  store.close();
});

test('rejects a reader that returns an unauthorized or nonadjacent endpoint', () => {
  const unauthorized: RelationshipReader = {
    canReadItem(itemId) {
      return itemId === id(1);
    },
    adjacent() {
      return {
        entries: [
          {
            cursor: `link:out:${id(2)}`,
            relation: { kind: 'link', sourceId: id(1), targetId: id(2) },
          },
        ],
        nextCursor: null,
      };
    },
  };
  expect(() => readNeighborhood(unauthorized, id(1), limits)).toThrow(
    'Relationship reader returned an unauthorized item',
  );
  const nonadjacent: RelationshipReader = {
    canReadItem() {
      return true;
    },
    adjacent() {
      return {
        entries: [
          {
            cursor: `link:out:${id(3)}`,
            relation: { kind: 'link', sourceId: id(2), targetId: id(3) },
          },
        ],
        nextCursor: null,
      };
    },
  };
  expect(() => readNeighborhood(nonadjacent, id(1), limits)).toThrow(
    'Relationship reader returned a nonadjacent item',
  );
});

test('upgrades frozen v5 file, rolls back a failed step, and retries the same file', ({
  sqlite,
}) => {
  const fixture = readFileSync(
    resolve('fixtures/primary-sqlite/version-5.sql'),
    'utf8',
  );
  const raw = sqlite.open();
  raw.exec(fixture);
  raw.close();
  const blocker = sqlite.open();
  blocker.exec('CREATE TABLE item_links (conflict TEXT)');
  blocker.close();
  const beforeFailure = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow();
  expect(readFileSync(sqlite.databasePath)).toEqual(beforeFailure);
  const failed = sqlite.open();
  expect(failed.pragma('user_version', { simple: true })).toBe(5);
  expect(
    failed
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'item_memberships'")
      .get(),
  ).toBeUndefined();
  failed.exec('DROP TABLE item_links');
  failed.close();
  const store = new SqliteStore(sqlite.databasePath);
  expect(store.status().schemaVersion).toBe(11);
  expect(
    store.read((session) =>
      session.get('SELECT title FROM content_items WHERE id = ?', [
        '87ef915e-06fc-4d13-8f50-4c66b724ce74',
      ]),
    ),
  ).toEqual({ title: 'Old note' });
  store.close();
  const reopened = new SqliteStore(sqlite.databasePath);
  expect(reopened.status().schemaVersion).toBe(11);
  reopened.close();
  const backup = readdirSync(sqlite.root).find((name) =>
    name.startsWith('pre-upgrade-v5-'),
  );
  expect(backup).toBeDefined();
  const saved = new Database(
    join(sqlite.root, backup ?? '', 'ariadne.sqlite'),
    { readonly: true },
  );
  expect(saved.pragma('user_version', { simple: true })).toBe(5);
  expect(
    saved
      .prepare('SELECT title FROM content_items WHERE id = ?')
      .get('87ef915e-06fc-4d13-8f50-4c66b724ce74'),
  ).toEqual({ title: 'Old note' });
  saved.close();
});
