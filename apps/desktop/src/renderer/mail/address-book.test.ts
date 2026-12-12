import { describe, expect, it } from 'vitest';
import {
  pastAddresses,
  readRecipients,
  suggestAddresses,
  withRecipient,
} from './address-book.ts';

const ann = { name: 'Ann Lee', address: 'ann@example.com' };
const bo = { name: 'Bo Annand', address: 'bo@example.com' };
const joan = { name: '', address: 'joan@example.com' };
const lea = { name: 'Léa Martin', address: 'lm@example.com' };

describe('address book', () => {
  it('lists each person once, newest first, without the user', () => {
    expect(
      pastAddresses(
        [
          ann,
          { name: 'Me', address: 'Me@example.com' },
          { name: 'Ann', address: 'ANN@example.com' },
          { name: 'Nobody', address: '' },
          bo,
        ],
        'me@example.com',
      ),
    ).toEqual([ann, bo]);
  });

  it('suggests after two letters, by the start of a word', () => {
    const book = [joan, bo, ann];
    expect(suggestAddresses(book, 'a')).toEqual([]);
    expect(suggestAddresses(book, 'an')).toEqual([bo, ann]);
    expect(suggestAddresses(book, 'LEE')).toEqual([ann]);
    expect(suggestAddresses(book, 'jo')).toEqual([joan]);
    expect(suggestAddresses(book, 'xa')).toEqual([]);
    expect(suggestAddresses([lea], 'lea')).toEqual([lea]);
    expect(suggestAddresses([lea], 'LÉ')).toEqual([lea]);
    expect(suggestAddresses(book, 'exa')).toEqual(book);
    expect(suggestAddresses(book, 'an', ['Bo@example.com'])).toEqual([ann]);
  });

  it('reads the To field', () => {
    expect(
      readRecipients(
        'Ann Lee <ann@example.com>, bo@example.com; ann@EXAMPLE.com, ',
      ),
    ).toEqual({
      addresses: ['Ann Lee <ann@example.com>', 'bo@example.com'],
      bad: [],
    });
    expect(readRecipients('ann, bo@example.com')).toEqual({
      addresses: ['bo@example.com'],
      bad: ['ann'],
    });
    expect(readRecipients('  ')).toEqual({ addresses: [], bad: [] });
  });

  it('keeps separators inside a quoted name and excludes the address from suggestions', () => {
    const entry = '"Lee, Ann; Team" <ann@example.com>';
    const { addresses, bad } = readRecipients(
      entry + ', ANN@example.com; bo@example.com',
    );
    expect(bad).toEqual([]);
    expect(addresses).toEqual([entry, 'bo@example.com']);
    expect(suggestAddresses([ann], 'an', addresses)).toEqual([]);
  });

  it('puts a picked address in place of what is typed', () => {
    expect(withRecipient('bo@example.com, an', 'ann@example.com')).toBe(
      'bo@example.com, ann@example.com, ',
    );
    expect(withRecipient('an', 'ann@example.com')).toBe('ann@example.com, ');
  });
});
