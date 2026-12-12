import { describe, expect, it } from 'vitest';
import {
  recipientField,
  replyRecipients,
  type RepliedMessage,
} from './recipients.ts';

const ann = { name: 'Ann', address: 'ann@example.com' };
const bo = { name: '', address: 'bo@example.com' };
const cy = { name: 'Cy', address: 'cy@example.com' };
const me = { name: 'Me', address: 'Me@Example.com' };

const message = (
  overrides: Omit<Partial<RepliedMessage>, 'thread'> & {
    thread?: Partial<RepliedMessage['thread']>;
  } = {},
): RepliedMessage => ({
  folder: 'inbox',
  from: ann,
  me: 'me@example.com',
  ...overrides,
  thread: { replyTo: undefined, to: [me, bo], cc: [cy], ...overrides.thread },
});

describe('replyRecipients', () => {
  it('replies to the sender, or the address the message asks for', () => {
    expect(replyRecipients({ kind: 'reply', message: message() })).toEqual({
      to: [ann],
      cc: [],
    });
    const list = { name: 'List', address: 'list@example.com' };
    expect(
      replyRecipients({
        kind: 'reply',
        message: message({ thread: { replyTo: list } }),
      }),
    ).toEqual({ to: [list], cc: [] });
  });

  it('replies to all but the user, each address once', () => {
    expect(
      replyRecipients({
        kind: 'replyAll',
        message: message({
          thread: {
            cc: [cy, { name: 'Ann again', address: 'ANN@example.com' }],
          },
        }),
      }),
    ).toEqual({ to: [ann, bo], cc: [cy] });
  });

  it('answers the people a message from Sent went to', () => {
    const mine = message({ folder: 'sent', from: me, thread: { to: [bo] } });
    expect(replyRecipients({ kind: 'reply', message: mine })).toEqual({
      to: [bo],
      cc: [],
    });
    expect(replyRecipients({ kind: 'replyAll', message: mine })).toEqual({
      to: [bo],
      cc: [cy],
    });
  });

  it('starts a forward with nobody', () => {
    expect(replyRecipients({ kind: 'forward', message: message() })).toEqual({
      to: [],
      cc: [],
    });
  });

  it('never lists more than a mail can go to', () => {
    const many = Array.from({ length: 60 }, (_, at) => ({
      name: '',
      address: `p${at}@example.com`,
    }));
    const { to, cc } = replyRecipients({
      kind: 'replyAll',
      message: message({
        thread: {
          to: many,
          cc: many.map((p) => ({ ...p, address: `c${p.address}` })),
        },
      }),
    });
    expect(to).toHaveLength(50);
    expect(cc).toEqual([]);
  });
});

describe('recipientField', () => {
  it('writes names that cannot split into a second entry', () => {
    expect(
      recipientField([
        { name: 'Lee, Ann <x@evil.example>; "', address: 'ann@example.com' },
        bo,
      ]),
    ).toBe(
      '"Lee, Ann <x@evil.example>; \\"" <ann@example.com>, bo@example.com',
    );
  });
});
