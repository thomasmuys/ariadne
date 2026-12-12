import { describe, expect, it } from 'vitest';
import {
  chipLabel,
  filterSuggestions,
  narrowedEmptyText,
} from './filter-words.ts';

// Friday 11 December 2026.
const now = new Date(2026, 11, 11, 9, 0);
const projects = [
  { id: 'p-cave', name: 'Cave Game' },
  { id: 'p-garden', name: 'Garden' },
];

describe('chipLabel', () => {
  it('names each filter in plain words', () => {
    const filters = {
      kind: 'chat' as const,
      project: projects[0]!,
      after: { day: '2026-12-10', words: 'yesterday' },
      before: { day: '2025-12-14', words: '14 dec 2025' },
    };
    expect(chipLabel('kind', filters, now)).toBe('Chats');
    expect(chipLabel('project', filters, now)).toBe('#Cave Game');
    expect(chipLabel('after', filters, now)).toBe('From yesterday');
    // The day's words follow the system's language: Dec 14, 2025 or 14 Dec 2025.
    expect(chipLabel('before', filters, now)).toMatch(
      /^Before (Dec 14, 2025|14 Dec 2025)$/,
    );
  });
});

describe('filterSuggestions', () => {
  const offered = (text: string, filters = {}) =>
    filterSuggestions(text, { projects, filters, now }).map(
      (offer) => offer.label,
    );

  it('offers the kinds until one is chosen', () => {
    expect(offered('')).toEqual([
      'Pages',
      'Tasks',
      'Mail',
      'Events',
      'Chats',
      'Runs',
      'Files',
      'Tabs',
      'Web',
    ]);
    expect(offered('plan', { kind: 'page' })).toEqual([]);
  });

  it('offers projects by any word of their name after #', () => {
    expect(offered('plan #ga')).toEqual(['#Cave Game', '#Garden']);
    expect(offered('plan #gar')).toEqual(['#Garden']);
    // A name of several words, still being typed.
    expect(offered('plan #cave g')).toEqual(['#Cave Game']);
    expect(offered('plan #cave x')).toHaveLength(9);
    expect(offered('#nothing')).toEqual([]);
    const [first] = filterSuggestions('plan #gar', {
      projects,
      filters: {},
      now,
    });
    expect(first).toMatchObject({
      filters: { project: { id: 'p-garden' } },
      from: 5,
    });
  });

  it('offers days after after: and before:', () => {
    const days = (text: string) =>
      filterSuggestions(text, { projects, filters: {}, now }).map(
        (offer) => offer.filters.after?.day ?? offer.filters.before?.day,
      );
    expect(offered('after:').slice(0, 3)).toEqual([
      'Today',
      'Yesterday',
      'This week',
    ]);
    expect(days('after:')).toEqual([
      '2026-12-11',
      '2026-12-10',
      '2026-12-07',
      '2026-11-30',
      '2026-12-01',
      '2026-11-01',
    ]);
    expect(days('before:la')).toEqual(['2026-11-30', '2026-11-01']);
    expect(offered('before:la')).toHaveLength(2);
  });
});

describe('narrowedEmptyText', () => {
  const text = (words: string, filters: object, hasFolders = true) =>
    narrowedEmptyText({ words, filters }, { hasFolders });

  it('says why files, mail, chats and sites can find nothing', () => {
    expect(text('spawn', { kind: 'file' }, false)).toMatch(/^Choose a project/);
    expect(text('sp', { kind: 'file' })).toBe(
      'Type at least 3 letters to search inside files.',
    );
    expect(
      text('spawn', { kind: 'file', after: { day: '2026-12-01', words: '' } }),
    ).toMatch(/^Lines in files have no date/);
    expect(text('ann', { kind: 'mail', project: projects[0] })).toBe(
      'Mail has no project. Remove the project filter to find them.',
    );
    expect(text('', { kind: 'web' })).toMatch(/^Type words to find sites/);
    expect(text('plan', { kind: 'page' })).toBeUndefined();
  });
});
