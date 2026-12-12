import { describe, expect, it } from 'vitest';
import { collectHandlers, type HostFeature } from './host-feature.ts';

describe('collectHandlers', () => {
  it("puts every feature's handlers in one object", () => {
    const daily: HostFeature<'daily.list'> = {
      handlers: { 'daily.list': () => [] },
    };
    const inbox: HostFeature<'capture.note'> = {
      handlers: {
        'capture.note': () => ({ pageId: 'p', title: 'Inbox', created: false }),
      },
    };
    expect(Object.keys(collectHandlers([daily, inbox]))).toEqual([
      'daily.list',
      'capture.note',
    ]);
  });

  it('refuses a method two features both serve', () => {
    const one: HostFeature<'capture.note'> = {
      handlers: {
        'capture.note': () => ({ pageId: 'p', title: 'Inbox', created: false }),
      },
    };
    expect(() => collectHandlers([one, { ...one }])).toThrow(
      'Two features serve capture.note',
    );
  });
});
