import { describe, expect, it } from 'vitest';
import { parseBrowserAction } from './browser-state.ts';

describe('parseBrowserAction', () => {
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

  it('refuses anything else', () => {
    expect(parseBrowserAction(undefined)).toBeUndefined();
    expect(parseBrowserAction({ type: 'eval', id: 'tab-1' })).toBeUndefined();
    expect(parseBrowserAction({ type: 'back' })).toBeUndefined();
    expect(
      parseBrowserAction({ type: 'navigate', id: 'tab-1' }),
    ).toBeUndefined();
    expect(parseBrowserAction({ type: 'layout' })).toBeUndefined();
  });

  it('cuts very long addresses', () => {
    const action = parseBrowserAction({
      type: 'open',
      text: 'a'.repeat(10_000),
    });
    expect(action?.type === 'open' && action.text?.length).toBe(2048);
  });
});
