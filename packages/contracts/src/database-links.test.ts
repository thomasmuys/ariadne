import { describe, expect, it } from 'vitest';
import { typicalMs } from '../../../test-fixtures/timing.ts';
import {
  contactRef,
  personName,
  personParts,
  personRefProblem,
} from './database-links.ts';
import { propertyValueProblem, propertyValueText } from './property-values.ts';

const relation = {
  name: 'Authors',
  type: 'relation' as const,
  options: { relation: { to: 'tasks' as const } },
};
const person = { name: 'Who', type: 'person' as const, options: {} };
const ID = '0b5d3c2e-3f4a-4b6c-8d9e-0f1a2b3c4d5e';

describe('people', () => {
  it('takes refs apart: you, an identity, a contact', () => {
    expect(personParts('me')).toEqual({ kind: 'me' });
    expect(personParts(`identity:${ID}`)).toEqual({ kind: 'identity', id: ID });
    expect(personParts('Ann Lee <ann@example.com>')).toEqual({
      kind: 'contact',
      name: 'Ann Lee',
      address: 'ann@example.com',
    });
    expect(personParts('ann@example.com')).toMatchObject({ name: '' });
    expect(personParts('Ann')).toMatchObject({ name: 'Ann', address: '' });
  });

  it('names them, identities by their names when known', () => {
    const names = new Map([[ID, 'Work']]);
    expect(personName('me')).toBe('You');
    expect(personName(`identity:${ID}`, names)).toBe('Work');
    expect(personName(`identity:${ID}`)).toBe('An identity');
    expect(personName('ann@example.com')).toBe('ann@example.com');
  });

  it('makes contact refs without anything that would break them', () => {
    expect(contactRef('"Ann <Lee>"', 'ANN@example.com')).toBe(
      'Ann Lee <ann@example.com>',
    );
    expect(contactRef('ann@example.com', 'ann@example.com')).toBe(
      'ann@example.com',
    );
    expect(contactRef('Ann', '')).toBe('Ann');
  });

  it('refuses refs that are blank, too long, on two lines or a bad identity', () => {
    expect(personRefProblem('')).toBeDefined();
    expect(personRefProblem(' me')).toBeDefined();
    expect(personRefProblem('a\nb')).toBeDefined();
    expect(personRefProblem('x'.repeat(301))).toBeDefined();
    expect(personRefProblem('identity:nope')).toBeDefined();
    expect(personRefProblem('Ann Lee <ann@example.com>')).toBeUndefined();
  });
});

describe('relation and person values', () => {
  it('take lists of ids and people, each once', () => {
    expect(propertyValueProblem(relation, [ID])).toBeUndefined();
    expect(propertyValueProblem(relation, ['T-12'])).toBe(
      'Authors links by id.',
    );
    expect(propertyValueProblem(relation, [ID, ID])).toContain('twice');
    expect(propertyValueProblem(relation, ID)).toContain('list');
    expect(propertyValueProblem(person, ['me', 'Ann'])).toBeUndefined();
    expect(propertyValueProblem(person, ['me', 'me'])).toContain('twice');
    expect(propertyValueProblem(person, ['identity:x'])).toContain('identity');
  });

  it('read as titles and names', () => {
    const title = (id: string) => (id === ID ? 'Dune' : undefined);
    expect(propertyValueText(relation, [ID], { title })).toBe('Dune');
    expect(propertyValueText(relation, [ID])).toBe(ID);
    expect(propertyValueText(person, ['me', 'Ann <a@b.co>'])).toBe('You, Ann');
  });
});

describe('person refs from untrusted text', () => {
  it('take apart crafted text in linear time', () => {
    const crafted = [
      `<${'!@'.repeat(50_000)}`,
      `${'\t'.repeat(100_000)}x`,
      `a${'\t'.repeat(100_000)}<b@c>`,
    ];
    expect(
      typicalMs(() => crafted.map((ref) => personParts(ref))),
    ).toBeLessThan(100);
    const kinds = crafted.map((ref) => personParts(ref));
    expect(kinds[2]).toEqual({ kind: 'contact', name: 'a', address: 'b@c' });
    expect(personParts('Ann Lee <ann@example.com>')).toEqual({
      kind: 'contact',
      name: 'Ann Lee',
      address: 'ann@example.com',
    });
    expect(personParts('Ann <not an address>').kind).toBe('contact');
  });
});
