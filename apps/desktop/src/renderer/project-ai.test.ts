// @vitest-environment happy-dom
import type { AiChoice, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  choiceFrom,
  choiceValue,
  followProjectAi,
  modelChoices,
  projectAi,
} from './project-ai.ts';
import { useConnectionNames } from './connection-names.ts';

const GAME = '00000000-0000-4000-a000-000000000001';

function project(ai: AiChoice | null): Project {
  return {
    id: GAME,
    name: 'Game',
    icon: '',
    color: null,
    pinned: false,
    position: 0,
    folders: [],
    ai,
    identityId: null,
    cloudRuns: false,
    codexCloudRuns: false,
    archivedAt: null,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

describe('project AI choice', () => {
  it('reads a select value back, models with colons included', () => {
    const local = { provider: 'local', model: 'qwen3:8b' } as const;
    expect(choiceValue(local)).toBe('local:qwen3:8b');
    expect(choiceFrom('local:qwen3:8b')).toEqual(local);
    expect(choiceFrom('')).toBeNull();
    // Providers that took an API key are gone.
    expect(choiceFrom('openai:gpt-6.2-sol')).toBeNull();
    expect(choiceFrom('local:bad name')).toBeNull();
  });

  it('follows the chosen project only when it or its model changes', () => {
    let state = projectAi([project(null)], undefined);
    const applied: (AiChoice | null)[] = [];
    const follow = followProjectAi(
      () => state,
      (choice) => applied.push(choice),
    );
    follow();
    follow();
    const gemini = { provider: 'local', model: 'gemma3:4b' } as const;
    state = projectAi([project(gemini)], GAME);
    follow();
    follow();
    state = projectAi([project(null)], GAME);
    follow();
    expect(applied).toEqual([null, gemini, null]);
  });
});

describe('modelChoices', () => {
  afterEach(() => useConnectionNames({}));

  it('lists each model under its connection, showing its route once picked', () => {
    const choices = modelChoices(null, ['qwen3:8b']);
    expect(choices.map((c) => [c.group, c.text, c.shown])).toEqual([
      ['Claude Code', 'Claude Opus 5.5', 'Claude Opus 5.5 · Claude Code'],
      ['Claude Code', 'Claude Fable 5.2', 'Claude Fable 5.2 · Claude Code'],
      ['Claude Code', 'Claude Sonnet 5.5', 'Claude Sonnet 5.5 · Claude Code'],
      ['Claude Code', 'Claude Haiku 5.5', 'Claude Haiku 5.5 · Claude Code'],
      ['Local model server', 'qwen3:8b', 'qwen3:8b · Local model server'],
    ]);
  });

  it('offers the models Claude Code listed, and a stored one it no longer lists', () => {
    const choices = modelChoices(
      { provider: 'claude', model: 'claude-old-1' },
      [],
      [{ id: 'claude-next-1', label: 'Claude Next 1' }],
    );
    expect(choices.map((c) => [c.value, c.text])).toEqual([
      ['claude:claude-next-1', 'Claude Next 1'],
      ['claude:claude-old-1', 'claude-old-1'],
    ]);
  });

  it('tells the same model apart by its connection', () => {
    const opus = modelChoices(null, ['claude-opus-5-5']).filter((c) =>
      /opus/i.test(c.text),
    );
    expect(opus.map((c) => [c.value, c.group, c.shown])).toEqual([
      [
        'claude:claude-opus-5-5',
        'Claude Code',
        'Claude Opus 5.5 · Claude Code',
      ],
      [
        'local:claude-opus-5-5',
        'Local model server',
        'claude-opus-5-5 · Local model server',
      ],
    ]);
  });

  it('uses the names the user gave connections', () => {
    useConnectionNames({ claude: 'Work Claude' });
    const [first] = modelChoices(null, []);
    expect(first).toMatchObject({
      value: 'claude:claude-opus-5-5',
      group: 'Work Claude',
      shown: 'Claude Opus 5.5 · Work Claude',
    });
  });
});
