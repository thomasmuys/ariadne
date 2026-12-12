import { describe, expect, it } from 'vitest';
import { offered, ToolGate, toolStep } from './tools.ts';

describe('the chat’s tools', () => {
  it('can read the agenda and meeting alert but leaves setting changes to agents and Settings', () => {
    const gate = new ToolGate();
    for (const name of [
      'list_calendar_events',
      'read_calendar_event',
      'get_meeting_alert',
    ]) {
      expect(offered(name)).toBe(true);
      expect(gate.refusal(name, {})).toBeUndefined();
      expect(toolStep({ name, input: {} })).toBeDefined();
    }
    expect(offered('set_meeting_alert')).toBe(false);
    expect(gate.refusal('set_meeting_alert', { minutes: null })).toBeDefined();
  });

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
