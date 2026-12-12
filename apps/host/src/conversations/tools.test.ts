import { describe, expect, it } from 'vitest';
import { offered, ToolGate, toolStep } from './tools.ts';

describe('the chat’s tools', () => {
  it('can read the agenda and meeting alert and uses change_setting for undoable changes', () => {
    const gate = new ToolGate();
    for (const name of [
      'list_calendar_events',
      'read_calendar_event',
      'get_settings',
      'get_meeting_alert',
    ]) {
      expect(offered(name)).toBe(true);
      expect(gate.refusal(name, {})).toBeUndefined();
      expect(toolStep({ name, input: {} })).toBeDefined();
    }
    expect(offered('change_setting')).toBe(true);
    expect(offered('set_meeting_alert')).toBe(false);
    expect(gate.refusal('set_meeting_alert', { minutes: null })).toBeDefined();
  });

  it('caps project changes separately from pages and tasks', () => {
    const gate = new ToolGate();
    for (const name of ['create_project', 'update_project', 'move_project']) {
      expect(offered(name)).toBe(true);
      expect(gate.refusal(name, {})).toBeUndefined();
      expect(toolStep({ name, input: {} })).toContain('project');
    }
    expect(gate.refusal('create_project', {})).toContain(
      'most changes to projects',
    );
    expect(gate.refusal('create_page', {})).toBeUndefined();
    expect(gate.refusal('create_task', {})).toBeUndefined();
    expect(offered('archive_project')).toBe(false);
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
