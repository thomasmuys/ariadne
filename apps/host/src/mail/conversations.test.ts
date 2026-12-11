import { describe, expect, it } from 'vitest';
import { conversationKeys, type ThreadLinks } from './conversations.ts';

function message(
  id: number,
  links: Partial<Omit<ThreadLinks, 'id'>> = {},
): ThreadLinks {
  return {
    id,
    folder: 'inbox',
    messageId: `<m${id}@example.com>`,
    inReplyTo: null,
    refs: null,
    threadId: null,
    ...links,
  };
}

/** Each message's conversation, as `{id: key}`. */
const keys = (messages: ThreadLinks[]) =>
  Object.fromEntries(conversationKeys(messages));

describe('conversationKeys', () => {
  it('keeps unrelated messages apart, whatever their subjects', () => {
    expect(keys([message(1), message(2)])).toEqual({ 1: 1, 2: 2 });
  });

  it('joins a reply to the message it answers, under the first one', () => {
    expect(
      keys([
        message(1),
        message(2, { inReplyTo: '<m1@example.com>' }),
        message(3, { refs: '<m1@example.com> <m2@example.com>' }),
      ]),
    ).toEqual({ 1: 1, 2: 1, 3: 1 });
  });

  it('joins a reply that came before the message it answers', () => {
    expect(
      keys([message(1, { inReplyTo: '<m2@example.com>' }), message(2)]),
    ).toEqual({ 1: 1, 2: 1 });
  });

  it('joins two replies to a message that is not kept', () => {
    expect(
      keys([
        message(5, { refs: '<gone@example.com>' }),
        message(6, { inReplyTo: '<gone@example.com>' }),
        message(7),
      ]),
    ).toEqual({ 5: 5, 6: 5, 7: 7 });
  });

  it("joins messages in the server's thread, though no header links them", () => {
    expect(
      keys([
        message(1, { threadId: '177' }),
        message(2, { threadId: '177', messageId: null }),
        message(3, { threadId: '178' }),
      ]),
    ).toEqual({ 1: 1, 2: 1, 3: 3 });
  });

  it('names a conversation by its first inbox message, not a sent one', () => {
    expect(
      keys([
        message(1, { folder: 'sent' }),
        message(4, { inReplyTo: '<m1@example.com>' }),
        message(2, { folder: 'sent', inReplyTo: '<m4@example.com>' }),
      ]),
    ).toEqual({ 1: 4, 2: 4, 4: 4 });
  });

  it('keeps one key as new mail joins a long chain', () => {
    const chain = Array.from({ length: 300 }, (_, at) =>
      message(at + 1, at === 0 ? {} : { inReplyTo: `<m${at}@example.com>` }),
    );
    const found = conversationKeys(chain);
    expect(new Set(found.values())).toEqual(new Set([1]));
  });

  it('ignores empty links', () => {
    expect(
      keys([
        message(1, { messageId: '', inReplyTo: '', refs: '', threadId: '' }),
        message(2, { messageId: '', inReplyTo: '', refs: '', threadId: '' }),
      ]),
    ).toEqual({ 1: 1, 2: 2 });
  });
});
