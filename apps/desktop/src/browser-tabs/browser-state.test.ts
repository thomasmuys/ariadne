import { describe, expect, it } from 'vitest';
import { parseBrowserAction } from './browser-state.ts';

describe('parseBrowserAction', () => {
  it('reads a reopen of a closed tab, in place of a tab or not', () => {
    expect(
      parseBrowserAction({ type: 'reopen', closed: 'closed-1', id: 'tab-2' }),
    ).toEqual({ type: 'reopen', closed: 'closed-1', id: 'tab-2' });
    expect(parseBrowserAction({ type: 'reopen', closed: 'closed-1' })).toEqual({
      type: 'reopen',
      closed: 'closed-1',
    });
    expect(parseBrowserAction({ type: 'reopen', closed: 5 })).toBeUndefined();
  });

  it('accepts the actions a window sends', () => {
    expect(parseBrowserAction({ type: 'open' })).toEqual({ type: 'open' });
    expect(parseBrowserAction({ type: 'open', text: 'a.com' })).toEqual({
      type: 'open',
      text: 'a.com',
    });
    expect(parseBrowserAction({ type: 'open', profile: 'p-1a' })).toEqual({
      type: 'open',
      profile: 'p-1a',
    });
    // A profile id that could not be one is dropped, not passed on.
    expect(parseBrowserAction({ type: 'open', profile: '../x' })).toEqual({
      type: 'open',
    });
    expect(
      parseBrowserAction({ type: 'navigate', id: 'tab-1', text: 'a.com' }),
    ).toEqual({ type: 'navigate', id: 'tab-1', text: 'a.com' });
    expect(parseBrowserAction({ type: 'back', id: 'tab-1' })).toEqual({
      type: 'back',
      id: 'tab-1',
    });
  });

  it('accepts a tab and its exact host for site sound', () => {
    const action = { type: 'mute-site', id: 'tab-2', site: 'radio.example' };
    expect(parseBrowserAction(action)).toEqual(action);
    for (const site of [
      null,
      '',
      'file:',
      'a/b',
      'user@a.example',
      'x'.repeat(254),
    ]) {
      expect(parseBrowserAction({ ...action, site })).toBeUndefined();
    }
  });

  it('rounds the page area and drops one without a size', () => {
    expect(
      parseBrowserAction({
        type: 'layout',
        shown: true,
        bounds: { x: 240.4, y: 80.6, width: 800.2, height: 600 },
      }),
    ).toEqual({
      type: 'layout',
      shown: true,
      bounds: { x: 240, y: 81, width: 800, height: 600 },
    });
    expect(
      parseBrowserAction({
        type: 'layout',
        shown: true,
        bounds: { x: 0, y: 0, width: 0, height: 600 },
      }),
    ).toEqual({ type: 'layout', shown: true });
  });

  it('accepts a permission answer with the screen picked to share', () => {
    const answer = { type: 'permission', id: 'tab-1', prompt: 'ask-1' };
    expect(parseBrowserAction({ ...answer, answer: 'block' })).toEqual({
      ...answer,
      answer: 'block',
    });
    expect(
      parseBrowserAction({ ...answer, answer: 'allow', source: 'window:7:0' }),
    ).toEqual({ ...answer, answer: 'allow', source: 'window:7:0' });
    expect(
      parseBrowserAction({ ...answer, answer: 'allow', source: 3 }),
    ).toBeUndefined();
    expect(parseBrowserAction({ ...answer, answer: 'maybe' })).toBeUndefined();
  });

  it('accepts a sign-in with what was typed, or a cancel', () => {
    const answer = { type: 'sign-in', id: 'tab-1', prompt: 'sign-in-1' };
    expect(parseBrowserAction(answer)).toEqual(answer);
    const credentials = { user: 'ann', password: 'pw' };
    expect(parseBrowserAction({ ...answer, credentials })).toEqual({
      ...answer,
      credentials,
    });
    expect(
      parseBrowserAction({ ...answer, credentials: { user: 'ann' } }),
    ).toBeUndefined();
    expect(
      parseBrowserAction({
        ...answer,
        credentials: { user: 'ann', password: 'x'.repeat(1025) },
      }),
    ).toBeUndefined();
    expect(parseBrowserAction({ ...answer, prompt: 7 })).toBeUndefined();
  });

  it('refuses anything else', () => {
    expect(parseBrowserAction(undefined)).toBeUndefined();
    expect(parseBrowserAction({ type: 'eval', id: 'tab-1' })).toBeUndefined();
    expect(parseBrowserAction({ type: 'back' })).toBeUndefined();
    expect(
      parseBrowserAction({ type: 'navigate', id: 'tab-1' }),
    ).toBeUndefined();
    expect(parseBrowserAction({ type: 'layout' })).toBeUndefined();
  });

  it('accepts finds and zooms, and cuts a long find', () => {
    const find = { type: 'find', id: 'tab-1', forward: false, again: true };
    expect(parseBrowserAction({ ...find, text: 'word' })).toEqual({
      ...find,
      text: 'word',
    });
    const long = parseBrowserAction({ ...find, text: 'a'.repeat(5000) });
    expect(long?.type === 'find' && long.text.length).toBe(500);
    expect(
      parseBrowserAction({ type: 'stop-find', id: 'tab-1', focusPage: true }),
    ).toEqual({ type: 'stop-find', id: 'tab-1', focusPage: true });
    expect(
      parseBrowserAction({ type: 'zoom', id: 'tab-1', change: 'reset' }),
    ).toEqual({ type: 'zoom', id: 'tab-1', change: 'reset' });
  });

  it('refuses a find without text or a direction, and an unknown zoom', () => {
    const find = { type: 'find', id: 'tab-1', forward: true, again: false };
    expect(parseBrowserAction({ ...find, text: '' })).toBeUndefined();
    expect(
      parseBrowserAction({ ...find, text: 'a', forward: 'yes' }),
    ).toBeUndefined();
    expect(
      parseBrowserAction({ type: 'stop-find', id: 'tab-1' }),
    ).toBeUndefined();
    expect(
      parseBrowserAction({ type: 'zoom', id: 'tab-1', change: 3 }),
    ).toBeUndefined();
    expect(parseBrowserAction({ type: 'zoom', change: 'in' })).toBeUndefined();
  });

  it('cuts very long addresses', () => {
    const action = parseBrowserAction({
      type: 'open',
      text: 'a'.repeat(10_000),
    });
    expect(action?.type === 'open' && action.text?.length).toBe(2048);
  });

  it('reads a tab move and its menu', () => {
    const move = { type: 'move', id: 'tab-1', over: 'tab-2', after: true };
    expect(parseBrowserAction(move)).toEqual(move);
    expect(parseBrowserAction({ ...move, over: '' })).toBe(undefined);
    expect(parseBrowserAction({ ...move, after: 'yes' })).toBe(undefined);
    expect(parseBrowserAction({ type: 'tab-menu', id: 'tab-1' })).toEqual({
      type: 'tab-menu',
      id: 'tab-1',
    });
    expect(
      parseBrowserAction({
        type: 'tab-menu',
        id: 'tab-1',
        at: { x: 4.4, y: 9 },
      }),
    ).toEqual({ type: 'tab-menu', id: 'tab-1', at: { x: 4, y: 9 } });
    expect(
      parseBrowserAction({ type: 'tab-menu', id: 'tab-1', at: { x: 'a' } }),
    ).toBe(undefined);
  });
});
