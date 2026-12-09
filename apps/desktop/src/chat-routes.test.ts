import { describe, expect, it } from 'vitest';
import { ChatRoutes } from './chat-routes.ts';

describe('ChatRoutes', () => {
  it('sends each reply only to the window that asked', () => {
    const routes = new ChatRoutes<string>();
    expect(routes.start('c1', 'a')).toBe(true);
    expect(routes.start('c1', 'b')).toBe(false);
    routes.start('c2', 'b');
    expect(routes.owner('c1')).toBe('a');
    expect(routes.owner('c2')).toBe('b');
    routes.finish('c1');
    expect(routes.owner('c1')).toBeUndefined();
  });

  it('lets a closing window and a lost connection end their chats', () => {
    const routes = new ChatRoutes<string>();
    routes.start('c1', 'a');
    routes.start('c2', 'a');
    routes.start('c3', 'b');
    expect(routes.release('a')).toEqual(['c1', 'c2']);
    expect(routes.drain()).toEqual([['c3', 'b']]);
    expect(routes.drain()).toEqual([]);
  });
});
