// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { templateChoices } from './template-menu.ts';

let n = 0;
function page(title: string, isTemplate: boolean): Page {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    parentId: null,
    title,
    position: n,
    isTemplate,
    isDatabase: false,
    icon: '',
    projectId: null,
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

describe('templateChoices', () => {
  it('offers an empty page, the user’s templates by title, the starters and Import CSV', () => {
    const review = page('Weekly review', true);
    const blank = page('', true);
    const choices = templateChoices([review, page('Notes', false), blank]);
    expect(choices.map((c) => [c.label, c.group])).toEqual([
      ['Empty page', undefined],
      ['Untitled', 'Your templates'],
      ['Weekly review', undefined],
      ['Game design doc', 'Starters'],
      ['Meeting notes', undefined],
      ['Bug report', undefined],
      ['Daily note', undefined],
      ['CSV file as a database…', 'Import'],
    ]);
    expect(choices.at(-1)?.importCsv).toBe(true);
    expect(choices[0]?.template).toBeUndefined();
    expect(choices[2]?.template).toEqual({ kind: 'page', id: review.id });
    expect(choices[3]?.template).toEqual({
      kind: 'starter',
      id: 'game-design-doc',
    });
  });

  it('leaves out the group of own templates when there are none', () => {
    const groups = templateChoices([page('Notes', false)]).flatMap((c) =>
      c.group ? [c.group] : [],
    );
    expect(groups).toEqual(['Starters', 'Import']);
  });

  it('leaves out a database’s row templates, which its New offers', () => {
    const bugs = { ...page('Bugs', false), isDatabase: true };
    const crash = { ...page('Crash', true), parentId: bugs.id };
    const labels = templateChoices([bugs, crash, page('Review', true)]).map(
      (c) => c.label,
    );
    expect(labels).toContain('Review');
    expect(labels).not.toContain('Crash');
  });
});
