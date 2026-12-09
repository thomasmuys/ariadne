import { describe, expect, it } from 'vitest';
import { mayCall, RENDERER_METHODS } from './ipc.ts';

describe('mayCall', () => {
  it('lets app windows call every renderer method', () => {
    for (const method of RENDERER_METHODS)
      expect(mayCall('app', method)).toBe(true);
    expect(mayCall('app', 'files.get')).toBe(false);
  });

  it('lets the capture window only add notes and tasks', () => {
    const allowed = RENDERER_METHODS.filter((method) =>
      mayCall('capture', method),
    );
    expect(allowed).toEqual(['tasks.create', 'inbox.add']);
    expect(mayCall('capture', 'pages.delete')).toBe(false);
    expect(mayCall('capture', 'ai.chat')).toBe(false);
  });

  it('refuses every other frame', () => {
    expect(mayCall('other', 'tasks.create')).toBe(false);
  });
});
