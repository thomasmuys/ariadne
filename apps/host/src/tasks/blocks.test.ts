import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let store: TaskStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new TaskStore(database.db);
});
afterEach(() => database.close());

const keys = (ids: readonly string[]) => ids.map((id) => store.get(id).key);

describe('blocking links', () => {
  it('links a blocker to the task it blocks, and takes the link off again', () => {
    const inventory = store.create('Inventory');
    const saves = store.create('Save system');
    const changes: TaskChange[] = [];
    store.onChange((change) => changes.push(change));

    const blocked = store.setBlock(
      { blockerId: inventory.id, blockedId: saves.id },
      true,
      'me',
    );
    expect(blocked.blockedBy).toEqual([inventory.id]);
    expect(store.get(inventory.id).blockedBy).toEqual([]);
    expect(changes).toEqual([{ kind: 'list', origin: 'me' }]);

    // Linking again changes nothing and tells no one.
    store.setBlock({ blockerId: inventory.id, blockedId: saves.id }, true);
    expect(changes).toHaveLength(1);

    const freed = store.setBlock(
      { blockerId: inventory.id, blockedId: saves.id },
      false,
    );
    expect(freed.blockedBy).toEqual([]);
    expect(changes).toHaveLength(2);
  });

  it('lists blockers by key and drops links to a deleted task', () => {
    const a = store.create('A');
    const b = store.create('B');
    const c = store.create('C');
    store.setBlock({ blockerId: c.id, blockedId: a.id }, true);
    store.setBlock({ blockerId: b.id, blockedId: a.id }, true);
    expect(keys(store.get(a.id).blockedBy)).toEqual(['T-2', 'T-3']);
    expect(store.list().find((t) => t.id === a.id)?.blockedBy).toEqual([
      b.id,
      c.id,
    ]);

    store.delete(b.id);
    expect(store.get(a.id).blockedBy).toEqual([c.id]);
    store.delete(a.id);
    store.setBlock({ blockerId: c.id, blockedId: store.create('D').id }, true);
    expect(store.get(c.id).blockedBy).toEqual([]);
  });

  it('refuses a task blocking itself, a loop and a missing task', () => {
    const a = store.create('A');
    const b = store.create('B');
    const c = store.create('C');
    expect(() =>
      store.setBlock({ blockerId: a.id, blockedId: a.id }, true),
    ).toThrow('A task cannot block itself.');
    store.setBlock({ blockerId: a.id, blockedId: b.id }, true);
    store.setBlock({ blockerId: b.id, blockedId: c.id }, true);
    expect(() =>
      store.setBlock({ blockerId: c.id, blockedId: a.id }, true),
    ).toThrow('T-1 blocks T-3 already.');
    expect(() =>
      store.setBlock(
        { blockerId: a.id, blockedId: '00000000-0000-4000-8000-000000000000' },
        true,
      ),
    ).toThrow('Task not found');
    expect(store.get(a.id).blockedBy).toEqual([]);
  });

  it('replaces the whole set of blockers or blocked tasks through setFields', () => {
    const a = store.create('A');
    const b = store.create('B');
    const c = store.create('C');
    store.setFields(a.id, { blockedBy: [b.id, c.id] });
    expect(store.get(a.id).blockedBy).toEqual([b.id, c.id]);
    store.setFields(a.id, { blockedBy: [c.id] });
    expect(store.get(a.id).blockedBy).toEqual([c.id]);

    // A blocks B and C now; C no longer blocks A, so no loop is left.
    store.setFields(a.id, { blockedBy: [], blocks: [b.id, c.id] });
    expect(store.get(a.id).blockedBy).toEqual([]);
    expect(store.get(b.id).blockedBy).toEqual([a.id]);
    expect(store.get(c.id).blockedBy).toEqual([a.id]);
  });

  it('turns a link round in one call', () => {
    const a = store.create('A');
    const b = store.create('B');
    store.setBlock({ blockerId: a.id, blockedId: b.id }, true);
    store.setFields(a.id, { blockedBy: [b.id], blocks: [] });
    expect(store.get(a.id).blockedBy).toEqual([b.id]);
    expect(store.get(b.id).blockedBy).toEqual([]);
  });

  it('keeps every link as it was when one in a set is refused', () => {
    const a = store.create('A');
    const b = store.create('B');
    store.setBlock({ blockerId: a.id, blockedId: b.id }, true);
    expect(() =>
      store.setFields(a.id, { blockedBy: [b.id], priority: 'high' }),
    ).toThrow('T-1 blocks T-2 already.');
    expect(store.get(a.id)).toMatchObject({ blockedBy: [], priority: 'none' });
    expect(store.get(b.id).blockedBy).toEqual([a.id]);
  });
});
