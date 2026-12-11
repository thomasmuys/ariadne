import { describe, expect, it } from 'vitest';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import {
  foldWord,
  isNearStart,
  MAX_NEAR,
  MAX_NEAR_WORDS,
  nearTerms,
  termsOf,
  widerQuery,
} from './near-words.ts';

/** A term list as the index would give it: sorted, each in `docs` items. */
const list = (entries: Record<string, number>) => {
  const terms = Object.keys(entries).sort();
  return termsOf(terms, Uint32Array.from(terms.map((t) => entries[t] ?? 0)));
};

describe('isNearStart', () => {
  it.each([
    ['lanturn', 'lantern', 'a wrong letter'],
    ['lanterns', 'lantern', 'one letter too many at the end'],
    ['lantrn', 'lantern', 'a missing letter'],
    ['lnatern', 'lantern', 'two letters swapped'],
    ['lanteen', 'lanterns', 'the start of a longer word'],
    ['plannig', 'planning', 'a missing letter inside'],
    ['landx', 'landscape', 'a wrong last letter: any word with the rest'],
  ])('takes %s for %s: %s', (word, term) => {
    expect(isNearStart(word, term)).toBe(true);
  });

  it.each([
    ['lantern', 'lantern', 'the word itself, which the index finds'],
    ['lant', 'lantern', 'its start, which the index finds'],
    ['lanturns', 'lantern', 'two typos'],
    ['lantern', 'lan', 'a much shorter word'],
    ['lxntxrn', 'lantern', 'two wrong letters'],
  ])('refuses %s for %s: %s', (word, term) => {
    expect(isNearStart(word, term)).toBe(false);
  });
});

describe('foldWord', () => {
  it('folds case and accents the way the index does', () => {
    expect(foldWord('Café')).toBe('cafe');
    expect(foldWord('ÉLAN')).toBe('elan');
  });

  it('leaves short and long words, numbers and underscores alone', () => {
    expect(foldWord('la')).toBeUndefined();
    expect(foldWord('x'.repeat(41))).toBeUndefined();
    expect(foldWord('8097')).toBeUndefined();
    expect(foldWord('v2beta')).toBeUndefined();
    expect(foldWord('snake_case')).toBeUndefined();
  });
});

describe('nearTerms', () => {
  const terms = list({
    planning: 3,
    plan: 9,
    island: 1,
    lantern: 2,
    landing: 5,
    lanterns: 1,
    kantern: 1,
  });

  it('finds the words a typed word sits inside, not those it starts', () => {
    expect(nearTerms('lan', terms)).toEqual(['plan', 'planning', 'island']);
  });

  it('forgives one typo from five letters, but not in the first letter', () => {
    expect(nearTerms('lanturn', terms)).toEqual(['lantern', 'lanterns']);
    expect(nearTerms('lantr', terms)).toEqual(['lantern', 'lanterns']);
    // `kantern` is a typo away, but in the first letter.
    expect(nearTerms('mantern', terms)).toEqual([]);
    // Four letters: only words it sits inside.
    expect(nearTerms('lanx', terms)).toEqual([]);
  });

  it('keeps the words most items hold, up to a cap', () => {
    const many = list(
      Object.fromEntries(
        Array.from({ length: 50 }, (_, at) => [`x${at}room`, at]),
      ),
    );
    const found = nearTerms('room', many);
    expect(found).toHaveLength(MAX_NEAR);
    expect(found[0]).toBe('x49room');
  });

  it('looks through 150,000 terms in a few milliseconds', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    let seed = 7;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    const entries: Record<string, number> = {};
    for (let at = 0; at < 150_000; at++) {
      let word = '';
      const length = 3 + (next() % 9);
      for (let i = 0; i < length; i++) word += letters[next() % 26];
      entries[word] = 1 + (next() % 50);
    }
    const big = list(entries);
    const slowest = Math.max(
      ...['lan', 'lanturn', 'ing', 'qwertyuiop'].map((word) =>
        typicalMs(() => nearTerms(word, big)),
      ),
    );
    // About 1.5 ms on a quiet machine.
    expect(slowest).toBeLessThan(30);
  });
});

describe('widerQuery', () => {
  const terms = list({ planning: 1, lantern: 1, room: 1, bathroom: 1 });

  it('adds near words to each typed word', () => {
    expect(widerQuery('lan Lanturn', terms)).toBe(
      '("lan"* OR "planning") AND ("Lanturn"* OR "lantern")',
    );
    expect(widerQuery('room 12', terms)).toBe(
      '("room"* OR "bathroom") AND "12"*',
    );
  });

  it('is undefined when no word has a near word, or before a list', () => {
    expect(widerQuery('plan', terms)).toBeUndefined();
    expect(widerQuery('" OR *', terms)).toBeUndefined();
    expect(widerQuery('lan', undefined)).toBeUndefined();
  });

  it('looks up only the first few words of a long paste', () => {
    const words = [...Array<string>(MAX_NEAR_WORDS).fill('zzz'), 'lan'];
    expect(widerQuery(words.join(' '), terms)).toBeUndefined();
  });
});
