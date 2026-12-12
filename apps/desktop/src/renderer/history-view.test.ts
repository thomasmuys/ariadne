// @vitest-environment happy-dom
import {
  PAGE_CONTENT_FIELD,
  type HostEvent,
  type PageVersion,
} from '@ariadne/contracts';
import { toBase64 } from '@ariadne/editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { RowVersion } from './history-properties.ts';
import { createHistoryView } from './history-view.ts';

const PAGE = '00000000-0000-4000-8000-000000000001';

function docWith(...paragraphs: string[]): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(
    0,
    paragraphs.map((text) => {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(text)]);
      return p;
    }),
  );
  return doc;
}

const state = (doc: Y.Doc) => toBase64(Y.encodeStateAsUpdate(doc));

function setup({ saved = true } = {}) {
  document.body.innerHTML = '<section id="history" hidden></section>';
  const root = document.querySelector<HTMLElement>('#history')!;
  let versions: PageVersion[] = [
    {
      id: 2,
      createdAt: new Date().toISOString(),
      author: 'agent',
      restoredFrom: null,
    },
    {
      id: 1,
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      author: 'user',
      restoredFrom: null,
    },
  ];
  const states = new Map([
    [2, state(docWith('Agent rewrite'))],
    [1, state(docWith('Thomas wrote this', 'Second line'))],
  ]);
  const calls: { method: string; params: unknown }[] = [];
  /** A row's values by version, for a page that is a database row. */
  const rows = new Map<number, RowVersion>();
  let versionGate: Promise<void> = Promise.resolve();
  const listeners = new Set<(event: HostEvent) => void>();
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const p = params as { id: string; versionId: number };
      switch (method) {
        case 'pages.history':
          return versions;
        case 'pages.version':
          await versionGate;
          return { state: states.get(p.versionId)! };
        case 'databases.rowVersion':
          return rows.get(p.versionId) ?? null;
        case 'pages.restore':
          return {
            update: toBase64(new Uint8Array([1, 2, 3])),
            updatedAt: new Date().toISOString(),
          };
      }
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const live = docWith('Agent rewrite');
  const previews: string[] = [];
  const previewLabels: string[] = [];
  const applied: Uint8Array[] = [];
  const notices: string[] = [];
  const errors: unknown[] = [];
  const onClose = vi.fn();
  const view = createHistoryView({
    root,
    api: api as never,
    current: () => ({ id: PAGE, title: 'Plan', doc: live }),
    mountPreview: (element, doc, label) => {
      const text = doc.getXmlFragment(PAGE_CONTENT_FIELD).toString();
      previews.push(text);
      previewLabels.push(label());
      element.textContent = text;
      return () => element.replaceChildren();
    },
    pageTitle: () => undefined,
    saveNow: async () => saved,
    applyRestore: (_id, update) => applied.push(update),
    onClose,
    onNotice: (text) => notices.push(text),
    onError: (error) => errors.push(error),
  });
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(text),
    )!;
  return {
    root,
    view,
    calls,
    previews,
    previewLabels,
    applied,
    notices,
    errors,
    onClose,
    emit,
    settle,
    button,
    setVersions: (next: PageVersion[]) => (versions = next),
    rows,
    /** Holds `pages.version` answers until the returned function runs. */
    holdVersions: () => {
      let release!: () => void;
      versionGate = new Promise((resolve) => (release = resolve));
      return release;
    },
  };
}

describe('history view', () => {
  // Versions are labelled Today or Yesterday, so keep the clock away from
  // midnight: a version made a minute ago must still be today.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists versions newest first and previews the newest', async () => {
    const t = setup();
    await t.view.show();
    await t.settle();
    expect(t.root.hidden).toBe(false);
    expect(t.root.querySelector('h1')?.textContent).toBe('History of “Plan”');
    const items = [...t.root.querySelectorAll('.history-list li')].map(
      (li) => li.querySelector('.history-who')?.textContent,
    );
    expect(items).toEqual(['Agent', 'You']);
    expect(t.previews).toEqual(['<paragraph>Agent rewrite</paragraph>']);
    expect(t.previewLabels).toHaveLength(1);
    expect(t.previewLabels[0]).toMatch(/^Plan as of /);
    expect(
      t.root.querySelector('.history-list button[aria-current="true"]')
        ?.textContent,
    ).toContain('Agent');
  });

  it('opens on the version an agent was told, or the newest once it is gone', async () => {
    const t = setup();
    await t.view.show(1);
    await t.settle();
    expect(t.previews).toEqual([
      '<paragraph>Thomas wrote this</paragraph><paragraph>Second line</paragraph>',
    ]);
    expect(
      t.root.querySelector('.history-list button[aria-current="true"]')
        ?.textContent,
    ).toContain('You');
    expect(t.notices).toEqual([]);

    t.view.hide();
    await t.view.show(99);
    await t.settle();
    expect(t.previews.at(-1)).toBe('<paragraph>Agent rewrite</paragraph>');
    expect(t.notices).toEqual([
      'That version is no longer kept: History keeps a page’s last 100 versions. Showing the newest.',
    ]);
  });

  it('compares a version with the page now', async () => {
    const t = setup();
    await t.view.show();
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    await t.settle();
    expect(t.previews.at(-1)).toContain('Thomas wrote this');
    t.button('Compare with now').click();
    const lines = [...t.root.querySelectorAll('.history-diff li')].map((li) => [
      li.className,
      li.textContent,
    ]);
    expect(lines).toEqual([
      ['removed', 'Removed: Thomas wrote this'],
      ['removed', 'Removed: Second line'],
      ['added', 'Added: Agent rewrite'],
    ]);
    // The newest version is the page as it is now.
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[0]!
      .click();
    await t.settle();
    expect(t.root.querySelector('.history-body')?.textContent).toBe(
      'This version is the same as the page now.',
    );
  });

  it('restores the chosen version after saving, then goes back to the page', async () => {
    const t = setup();
    await t.view.show();
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    await t.settle();
    t.button('Restore this version').click();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'pages.restore',
      params: { id: PAGE, versionId: 1 },
    });
    expect(t.applied).toEqual([new Uint8Array([1, 2, 3])]);
    expect(t.root.hidden).toBe(true);
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(t.notices[0]).toMatch(/^Restored the version from Today/);
  });

  it('restores nothing when the latest edits could not be saved', async () => {
    const t = setup({ saved: false });
    await t.view.show();
    await t.settle();
    t.button('Restore this version').click();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'pages.restore')).toBe(false);
    expect(t.errors).toHaveLength(1);
    expect(t.root.hidden).toBe(false);
  });

  it('shows new versions as they are saved and keeps the choice', async () => {
    const t = setup();
    await t.view.show();
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    await t.settle();
    t.setVersions([
      {
        id: 3,
        createdAt: new Date().toISOString(),
        author: 'user',
        restoredFrom: null,
      },
      {
        id: 2,
        createdAt: new Date().toISOString(),
        author: 'agent',
        restoredFrom: null,
      },
      {
        id: 1,
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        author: 'user',
        restoredFrom: null,
      },
    ]);
    t.emit({ type: 'event', event: 'page.versions', data: { id: PAGE } });
    await t.settle();
    expect(t.root.querySelectorAll('.history-list li')).toHaveLength(3);
    expect(
      t.root.querySelector('.history-list button[aria-current="true"]')
        ?.textContent,
    ).toContain('You');
    expect(t.previews.at(-1)).toContain('Thomas wrote this');
  });

  it('closes with Escape and says when there are no versions yet', async () => {
    const t = setup();
    t.setVersions([]);
    await t.view.show();
    expect(t.root.querySelector('.history-body')?.textContent).toMatch(
      /^No earlier versions yet/,
    );
    t.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.root.hidden).toBe(true);
    expect(t.onClose).toHaveBeenCalledOnce();
  });

  it('shows a version that was loading when a new version was saved', async () => {
    const t = setup();
    await t.view.show();
    await t.settle();
    const release = t.holdVersions();
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    t.emit({ type: 'event', event: 'page.versions', data: { id: PAGE } });
    await t.settle();
    release();
    await t.settle();
    expect(t.previews.at(-1)).toContain('Thomas wrote this');
  });

  it('shows, compares and restores a row’s properties with its text', async () => {
    const t = setup();
    const stage = {
      id: '00000000-0000-4000-8000-0000000000a1',
      databaseId: PAGE,
      name: 'Stage',
      type: 'select' as const,
      options: {
        choices: [
          { id: 'idea', name: 'Idea' },
          { id: 'done', name: 'Done' },
        ],
      },
    };
    const note = {
      ...stage,
      id: `${stage.id.slice(0, -1)}2`,
      name: 'Note',
      type: 'text' as const,
      options: {},
    };
    const row = (values: RowVersion['values']): RowVersion => ({
      properties: [stage, note],
      values,
      now: { [stage.id]: 'done' },
    });
    t.rows.set(1, row({ [stage.id]: 'idea', [note.id]: 'Spicy' }));
    t.rows.set(2, row({ [stage.id]: 'done' }));
    await t.view.show();
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    await t.settle();
    const shown = t.root.querySelector('.history-properties');
    expect(shown?.getAttribute('aria-label')).toBe('Properties');
    expect(
      [...(shown?.querySelectorAll('li') ?? [])].map((li) => li.textContent),
    ).toEqual(['StageIdea', 'NoteSpicy']);

    t.button('Compare with now').click();
    const lines = [...t.root.querySelectorAll('.history-diff li')].map(
      (li) => li.textContent,
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        'Removed: Stage: Idea',
        'Removed: Note: Spicy',
        'Added: Stage: Done',
      ]),
    );

    // The values change meanwhile: the comparison follows.
    t.rows.set(1, {
      ...row({ [stage.id]: 'idea', [note.id]: 'Spicy' }),
      now: { [stage.id]: 'idea', [note.id]: 'Spicy' },
    });
    t.emit({
      type: 'event',
      event: 'databases.changed',
      data: { databaseId: PAGE, rows: [PAGE] },
    });
    await t.settle();
    expect(
      [...t.root.querySelectorAll('.history-diff li')].map(
        (li) => li.textContent,
      ),
    ).not.toContain('Added: Stage: Done');

    t.rows.set(1, row({ [stage.id]: 'idea', [note.id]: 'Spicy' }));
    t.root
      .querySelectorAll<HTMLButtonElement>('.history-list button')[1]!
      .click();
    await t.settle();
    t.button('Restore this version').click();
    await t.settle();
    expect(t.notices.at(-1)).toMatch(
      /^Restored the version from .*, its properties too\. Ctrl\+Z takes back the text; History keeps the properties as they were\.$/,
    );
  });
});
