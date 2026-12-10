import { MAX_ARTIFACT_HTML_CHARS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { ArtifactStore, type ArtifactChange } from './store.ts';

let database: OpenedDatabase;
let store: ArtifactStore;
let changes: ArtifactChange[];
let now: Date;

beforeEach(() => {
  database = openDatabase(':memory:');
  now = new Date('2026-12-10T09:00:00.000Z');
  store = new ArtifactStore(database.db, () => now);
  changes = [];
  store.onChange((change) => changes.push(change));
});

afterEach(() => database.close());

describe('ArtifactStore', () => {
  it('keeps an artifact, blocked from the network, and lists it without its HTML', () => {
    const made = store.create({
      title: '  Damage\ncalculator ',
      html: '<p>Hi</p>',
    });
    expect(made).toMatchObject({
      title: 'Damage calculator',
      html: '<p>Hi</p>',
      network: false,
      createdAt: '2026-12-10T09:00:00.000Z',
    });
    expect(store.list()).toEqual([
      {
        id: made.id,
        title: 'Damage calculator',
        network: false,
        createdAt: '2026-12-10T09:00:00.000Z',
        updatedAt: '2026-12-10T09:00:00.000Z',
      },
    ]);
    expect(changes).toEqual([{ kind: 'changed', artifact: store.list()[0] }]);
  });

  it('gives every change a later time, even within one millisecond', () => {
    const made = store.create({ title: 'A', html: '<p>1</p>' });
    const updated = store.update(made.id, { html: '<p>2</p>' });
    const allowed = store.setNetwork(made.id, true);
    expect(updated.updatedAt).toBe('2026-12-10T09:00:00.001Z');
    expect(allowed).toMatchObject({
      network: true,
      updatedAt: '2026-12-10T09:00:00.002Z',
    });
    expect(store.get(made.id)).toMatchObject({
      html: '<p>2</p>',
      network: true,
    });
  });

  it('takes web access away from new HTML, but not from a new title', () => {
    const made = store.create({ title: 'A', html: '<p>1</p>' });
    store.setNetwork(made.id, true);
    expect(store.update(made.id, { title: 'B' }).network).toBe(true);
    expect(store.update(made.id, { html: '<p>1</p>' }).network).toBe(true);
    expect(store.update(made.id, { html: '<p>2</p>' }).network).toBe(false);
  });

  it('refuses HTML over the limit', () => {
    const html = 'x'.repeat(MAX_ARTIFACT_HTML_CHARS + 1);
    expect(() => store.create({ title: 'Big', html })).toThrow(/at most/);
    expect(store.list()).toEqual([]);
  });

  it('names an artifact without a title', () => {
    expect(store.create({ title: ' ', html: '' }).title).toBe(
      'Untitled artifact',
    );
  });

  it('renames an artifact on one line, keeping its web access', () => {
    const made = store.create({ title: 'A', html: '<p>1</p>' });
    store.setNetwork(made.id, true);
    expect(store.rename(made.id, '  Damage\n calculator ')).toMatchObject({
      title: 'Damage calculator',
      network: true,
    });
    expect(store.get(made.id).html).toBe('<p>1</p>');
    expect(() => store.rename(crypto.randomUUID(), 'B')).toThrow(/gone/);
  });

  it('deletes an artifact once, and says it is gone after', () => {
    const made = store.create({ title: 'A', html: '' });
    expect(store.delete(made.id)).toBe(true);
    expect(store.delete(made.id)).toBe(false);
    expect(changes.at(-1)).toEqual({ kind: 'deleted', id: made.id });
    expect(() => store.get(made.id)).toThrow(/gone/);
    expect(() => store.setNetwork(made.id, true)).toThrow(/gone/);
  });
});
