import type { Conversation } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { testProject } from '../../project-settings/fake-projects-host.ts';
import {
  chatListRows,
  moveChoices,
  movedText,
  type ChatListRow,
} from './chat-projects.ts';

const game = testProject('Game', { icon: '🎮' });
const book = testProject('Book');
const old = testProject('Old', { archivedAt: '2026-12-01T00:00:00.000Z' });

const chat = (n: number, projectId: string | null): Conversation => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Chat ${n}`,
  status: 'idle',
  ai: null,
  projectId,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
});

/** The rows as short words: labels and notes as they read, chats as `title [project] @position`. */
const shape = (rows: ChatListRow[]) =>
  rows.map((row) =>
    row.kind === 'conversation'
      ? `${row.conversation.title}${row.project ? ` [${row.project.name}]` : ''} @${row.position}`
      : `${row.kind}: ${row.text}`,
  );

describe('the list of conversations by project', () => {
  const list = [
    chat(1, book.id),
    chat(2, game.id),
    chat(3, null),
    chat(4, game.id),
  ];
  const all = () => [game, book, old];

  it('puts the chosen project’s conversations first, then the rest naming theirs', () => {
    expect(shape(chatListRows(list, { chosen: () => game, all }))).toEqual([
      'label: 🎮 Game',
      'Chat 2 @0',
      'Chat 4 @1',
      'label: Other conversations',
      'Chat 1 [Book] @2',
      'Chat 3 @3',
    ]);
  });

  it('lists every conversation naming its project when none is chosen', () => {
    expect(shape(chatListRows(list, { chosen: () => undefined, all }))).toEqual(
      ['Chat 1 [Book] @0', 'Chat 2 [Game] @1', 'Chat 3 @2', 'Chat 4 [Game] @3'],
    );
  });

  it('says a chosen project has none yet, and leaves an empty list to its own note', () => {
    expect(
      shape(chatListRows([chat(3, null)], { chosen: () => book, all })),
    ).toEqual([
      'label: Book',
      'empty: No conversations in this project yet. New ones you start here belong to it.',
      'label: Other conversations',
      'Chat 3 @0',
    ]);
    expect(chatListRows([], { chosen: () => book, all })).toEqual([]);
  });

  it('treats a deleted project’s conversations as in none', () => {
    const gone = chat(5, '00000000-0000-4000-8000-0000000000ff');
    expect(
      shape(chatListRows([gone], { chosen: () => undefined, all })),
    ).toEqual(['Chat 5 @0']);
  });
});

describe('Move to project', () => {
  it('offers the projects in use, the conversation’s archived one, and No project', () => {
    expect(moveChoices([book, game, old], old.id)).toEqual([
      { label: '🎮 Game', projectId: game.id, checked: false },
      { label: 'Book', projectId: book.id, checked: false },
      { label: 'Old (archived)', projectId: old.id, checked: true },
      { label: 'No project', projectId: null, checked: false, separator: true },
    ]);
    expect(moveChoices([old], null)).toEqual([
      { label: 'No project', projectId: null, checked: true },
    ]);
  });

  it('says where it moved the conversation', () => {
    expect(movedText('Boss ideas', game)).toBe(
      'Moved “Boss ideas” to 🎮 Game.',
    );
    expect(movedText('Boss ideas', undefined)).toBe(
      'Moved “Boss ideas” out of its project.',
    );
  });
});
