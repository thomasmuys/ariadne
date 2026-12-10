import { describe, expect, it } from 'vitest';
import {
  MAX_DISMISSALS,
  MAX_WAITING,
  PermissionPrompts,
  type PermissionRequest,
} from './permission-prompts.ts';
import type {
  PermissionAnswers,
  PermissionKind,
  PermissionPrompt,
} from './site-permissions.ts';
import { decide } from './site-permissions.ts';

/** Prompts over one shared set of answers per origin, as the store keeps them. */
function setUp() {
  const shown = new Map<string, PermissionPrompt | undefined>();
  const prompts = new PermissionPrompts((tab, prompt) =>
    shown.set(tab, prompt),
  );
  const answers = new Map<string, PermissionAnswers>();
  const results: string[] = [];
  const request = (
    name: string,
    origin: string,
    kinds: PermissionKind[],
  ): PermissionRequest => ({
    origin,
    check: () => decide(answers.get(origin) ?? {}, kinds),
    remember: (asked, answer) => {
      const kept = { ...answers.get(origin) };
      for (const kind of asked) kept[kind] = answer;
      answers.set(origin, kept);
    },
    done: (granted) => results.push(`${name}:${granted}`),
  });
  return { prompts, shown, answers, results, request };
}

describe('PermissionPrompts', () => {
  it('asks one question at a time and settles what an answer covers', () => {
    const t = setUp();
    t.prompts.ask('tab-1', t.request('a', 'https://meet.example', ['camera']));
    t.prompts.ask(
      'tab-1',
      t.request('b', 'https://meet.example', ['camera', 'microphone']),
    );
    t.prompts.ask('tab-1', t.request('c', 'https://meet.example', ['camera']));
    const first = t.shown.get('tab-1')!;
    expect(first.kinds).toEqual(['camera']);
    t.prompts.answer('tab-1', first.id, 'allow');
    // b asks only for what is still open; c is covered by the answer.
    expect(t.results).toEqual(['a:true']);
    const second = t.shown.get('tab-1')!;
    expect(second.kinds).toEqual(['microphone']);
    t.prompts.answer('tab-1', second.id, 'block');
    expect(t.results).toEqual(['a:true', 'b:false', 'c:true']);
    expect(t.shown.get('tab-1')).toBeUndefined();
    expect(t.answers.get('https://meet.example')).toEqual({
      camera: 'allow',
      microphone: 'block',
    });
  });

  it('closing the bar refuses the site’s questions without keeping an answer', () => {
    const t = setUp();
    t.prompts.ask('tab-1', t.request('a', 'https://a.example', ['location']));
    t.prompts.ask('tab-1', t.request('b', 'https://b.example', ['camera']));
    t.prompts.ask('tab-1', t.request('c', 'https://a.example', ['camera']));
    t.prompts.answer('tab-1', t.shown.get('tab-1')!.id, 'dismiss');
    expect(t.results).toEqual(['a:false', 'c:false']);
    expect(t.answers.size).toBe(0);
    expect(t.shown.get('tab-1')?.origin).toBe('https://b.example');
  });

  it('stops asking a site the user keeps closing, until its page changes', () => {
    const t = setUp();
    for (let i = 0; i < MAX_DISMISSALS; i++) {
      t.prompts.ask(
        'tab-1',
        t.request(`r${i}`, 'https://a.example', ['camera']),
      );
      t.prompts.answer('tab-1', t.shown.get('tab-1')!.id, 'dismiss');
    }
    t.prompts.ask('tab-1', t.request('quiet', 'https://a.example', ['camera']));
    expect(t.results.at(-1)).toBe('quiet:false');
    expect(t.shown.get('tab-1')).toBeUndefined();
    // Another site still asks, and a new page starts over.
    t.prompts.ask('tab-1', t.request('other', 'https://b.example', ['camera']));
    expect(t.shown.get('tab-1')?.origin).toBe('https://b.example');
    t.prompts.drop('tab-1');
    t.prompts.ask('tab-1', t.request('again', 'https://a.example', ['camera']));
    expect(t.shown.get('tab-1')?.origin).toBe('https://a.example');
  });

  it('refuses everything a closed tab waited for, and too many at once', () => {
    const t = setUp();
    for (let i = 0; i <= MAX_WAITING; i++) {
      t.prompts.ask(
        'tab-1',
        t.request(`r${i}`, 'https://a.example', ['camera']),
      );
    }
    expect(t.results).toEqual([`r${MAX_WAITING}:false`]);
    t.prompts.ask('tab-2', t.request('other', 'https://b.example', ['camera']));
    t.prompts.drop('tab-1');
    expect(t.results).toHaveLength(MAX_WAITING + 1);
    expect(t.shown.get('tab-1')).toBeUndefined();
    // An answer to the dropped question does nothing.
    t.prompts.answer('tab-1', 'ask-1', 'allow');
    expect(t.answers.size).toBe(0);
    t.prompts.dropAll();
    expect(t.results.at(-1)).toBe('other:false');
  });

  it('shares only a screen or window the question offered', () => {
    const t = setUp();
    const share = [
      {
        id: 'screen:0:0',
        name: 'Entire screen',
        kind: 'screen' as const,
        thumbnail: '',
      },
    ];
    const picked: (string | undefined)[] = [];
    const sharing = (): PermissionRequest => ({
      origin: 'https://meet.example',
      check: () => [],
      remember: () => undefined,
      done: (granted, source) => picked.push(granted ? source : 'refused'),
      share,
    });
    t.prompts.ask('tab-1', sharing());
    const asked = t.shown.get('tab-1')!;
    expect(asked).toEqual({
      id: 'ask-1',
      origin: 'https://meet.example',
      kinds: [],
      share,
    });
    // Share without a pick, or with one not on the list, does nothing.
    t.prompts.answer('tab-1', 'ask-1', 'allow');
    t.prompts.answer('tab-1', 'ask-1', 'allow', 'window:9:0');
    expect(picked).toEqual([]);
    t.prompts.answer('tab-1', 'ask-1', 'allow', 'screen:0:0');
    expect(picked).toEqual(['screen:0:0']);
    // Asked again: closing the bar shares nothing.
    t.prompts.ask('tab-1', sharing());
    t.prompts.answer('tab-1', 'ask-2', 'dismiss');
    expect(picked).toEqual(['screen:0:0', 'refused']);
  });
});
