import { describe, expect, it } from 'vitest';
import { peopleLine } from './sender.ts';

const ann = { name: 'Ann Lee', address: 'ann@example.com' };
const bob = { name: '', address: 'bob.k@example.com' };
const me = { name: 'Thomas', address: 'me@example.com' };

describe('peopleLine', () => {
  it('names one person in full, and more by first name, the user as me', () => {
    expect(peopleLine([ann], 'me@example.com')).toBe('Ann Lee');
    expect(peopleLine([ann, bob, me], 'ME@example.com')).toBe('Ann, bob.k, me');
    expect(peopleLine([me], 'me@example.com')).toBe('me');
  });

  it('never leaves the row empty', () => {
    expect(peopleLine([], 'me@example.com')).toBe('Unknown sender');
    expect(peopleLine([{ name: '', address: '' }], '')).toBe('Unknown sender');
  });
});
