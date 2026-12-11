import { describe, expect, it } from 'vitest';
import {
  MAX_SIGN_INS_WAITING,
  signInQuestion,
  SignInQueue,
  type Credentials,
  type SignInPrompt,
} from './site-sign-in.ts';

const auth = {
  isProxy: false,
  host: 'intranet.example',
  port: 443,
  realm: 'Staff',
};
const details = (url: string, navigation = true, first = true) => ({
  url,
  isRequestForNavigation: navigation,
  firstAuthAttempt: first,
});

describe('signInQuestion', () => {
  it('asks for pages and frames being opened, saying how they are reached', () => {
    expect(
      signInQuestion(details('https://intranet.example/wiki'), auth, ''),
    ).toEqual({
      origin: 'https://intranet.example',
      realm: 'Staff',
      proxy: false,
      plain: false,
      retry: false,
      opening: true,
    });
    expect(
      signInQuestion(details('http://router.local/', true, false), auth, ''),
    ).toMatchObject({
      origin: 'http://router.local',
      plain: true,
      retry: true,
    });
  });

  it("lets other sites' images and scripts in a page ask nothing", () => {
    const page = 'https://news.example/story';
    expect(
      signInQuestion(details('https://ads.example/pixel', false), auth, page),
    ).toBeUndefined();
    // The page's own site may still ask, as for a script's request.
    expect(
      signInQuestion(details('https://news.example/api', false), auth, page),
    ).toMatchObject({ origin: 'https://news.example' });
  });

  it('names a proxy by its host and port', () => {
    const proxy = { isProxy: true, host: 'proxy.corp', port: 3128, realm: '' };
    expect(
      signInQuestion(details('https://example.com/', false), proxy, ''),
    ).toEqual({
      origin: 'proxy.corp:3128',
      realm: '',
      proxy: true,
      plain: false,
      retry: false,
      opening: false,
    });
  });

  it('keeps a realm on one line and short, and refuses other schemes', () => {
    const long = { ...auth, realm: `a\nb\u2028c${'x'.repeat(500)}` };
    const asked = signInQuestion(details('https://a.example/'), long, '');
    expect(asked?.realm.startsWith('a b c')).toBe(true);
    expect(asked?.realm.length).toBeLessThanOrEqual(200);
    expect(
      signInQuestion(details('ftp://a.example/'), auth, ''),
    ).toBeUndefined();
    expect(signInQuestion(details('nonsense'), auth, '')).toBeUndefined();
  });
});

describe('SignInQueue', () => {
  function setUp() {
    const shown: (SignInPrompt | undefined)[] = [];
    const ended: string[] = [];
    const queue = new SignInQueue((prompt) => shown.push(prompt));
    const ask = (name: string, origin = 'https://a.example', realm = 'r') =>
      queue.ask({
        question: {
          origin,
          realm,
          proxy: false,
          plain: false,
          retry: false,
          opening: true,
        },
        done: (credentials?: Credentials) =>
          ended.push(
            credentials
              ? `${name}:${credentials.user}/${credentials.password}`
              : `${name}:cancel`,
          ),
      });
    return { queue, shown, ended, ask };
  }

  it('shows one request at a time and answers the same site and realm at once', () => {
    const { queue, shown, ended, ask } = setUp();
    ask('page');
    ask('other', 'https://b.example');
    ask('image');
    expect(shown).toHaveLength(1);
    const first = shown[0]!;
    // An older bar's answer does nothing.
    queue.answer('sign-in-99', { user: 'x', password: 'y' });
    expect(ended).toEqual([]);
    queue.answer(first.id, { user: 'ann', password: 'pw' });
    expect(ended).toEqual(['page:ann/pw', 'image:ann/pw']);
    expect(shown.at(-1)?.origin).toBe('https://b.example');
    queue.answer(shown.at(-1)!.id);
    expect(ended.at(-1)).toBe('other:cancel');
    expect(shown.at(-1)).toBeUndefined();
  });

  it('cancels everything when the tab moves on, and refuses a flood', () => {
    const { queue, shown, ended, ask } = setUp();
    for (let i = 0; i < MAX_SIGN_INS_WAITING + 2; i++) ask(`r${i}`);
    expect(ended).toEqual([
      `r${MAX_SIGN_INS_WAITING}:cancel`,
      `r${MAX_SIGN_INS_WAITING + 1}:cancel`,
    ]);
    queue.drop();
    expect(ended).toHaveLength(MAX_SIGN_INS_WAITING + 2);
    expect(shown.at(-1)).toBeUndefined();
    // Nothing waits: dropping again shows nothing new.
    const count = shown.length;
    queue.drop();
    expect(shown).toHaveLength(count);
  });
});
