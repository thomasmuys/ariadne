import { describe, expect, it } from 'vitest';
import { collectHandlers, type HostFeature } from './host-feature.ts';

describe('collectHandlers', () => {
  it("puts every feature's handlers in one object", () => {
    const daily: HostFeature<'daily.list'> = {
      handlers: { 'daily.list': () => [] },
    };
    const inbox: HostFeature<'inbox.add'> = {
      handlers: { 'inbox.add': () => ({ pageId: 'p', created: false }) },
    };
    expect(Object.keys(collectHandlers([daily, inbox]))).toEqual([
      'daily.list',
      'inbox.add',
    ]);
  });

  it('refuses a method two features both serve', () => {
    const one: HostFeature<'inbox.add'> = {
      handlers: { 'inbox.add': () => ({ pageId: 'p', created: false }) },
    };
    expect(() => collectHandlers([one, { ...one }])).toThrow(
      'Two features serve inbox.add',
    );
  });
});
