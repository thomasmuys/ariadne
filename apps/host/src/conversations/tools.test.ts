import { describe, expect, it } from 'vitest';
import { offered, ToolGate, toolStep } from './tools.ts';

describe('the chat’s tools', () => {
  it('offers the search inside project files as a read, without a cap', () => {
    expect(offered('search_project_files')).toBe(true);
    const gate = new ToolGate(undefined);
    for (let i = 0; i < 20; i++)
      expect(
        gate.refusal('search_project_files', {
          project: 'Game',
          query: 'wave',
        }),
      ).toBeUndefined();
    expect(
      toolStep({ name: 'search_project_files', input: { query: 'SpawnWave' } }),
    ).toBe('Searching files for “SpawnWave”');
  });
});
