// @vitest-environment happy-dom
import type { AiChoice, Project } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  assistantChoiceOf,
  choiceFrom,
  choiceValue,
  followProjectAi,
  projectAi,
  projectAiField,
} from './project-ai.ts';

const GAME = '00000000-0000-4000-a000-000000000001';

function project(ai: AiChoice | null): Project {
  return {
    id: GAME,
    name: 'Game',
    icon: '',
    position: 0,
    folders: [],
    ai,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

describe('project AI choice', () => {
  it('reads a select value back, models with colons included', () => {
    const local = { provider: 'openai', model: 'qwen3:8b' } as const;
    expect(choiceValue(local)).toBe('openai:qwen3:8b');
    expect(choiceFrom('openai:qwen3:8b')).toEqual(local);
    expect(choiceFrom('')).toBeNull();
    expect(choiceFrom('retired:model')).toBeNull();
    expect(choiceFrom('google:bad name')).toBeNull();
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
    const gemini = { provider: 'google', model: 'gemini-4-neon' } as const;
    state = projectAi([project(gemini)], GAME);
    follow();
    follow();
    state = projectAi([project(null)], GAME);
    follow();
    expect(applied).toEqual([null, gemini, null]);
  });

  it('starts the assistant with the project model, Claude ones on the Claude sign-in', () => {
    expect(
      assistantChoiceOf({ provider: 'anthropic', model: 'claude-haiku-5-5' }),
    ).toEqual({ provider: 'claude', model: 'claude-haiku-5-5' });
    expect(
      assistantChoiceOf({ provider: 'google', model: 'gemini-4-neon' }),
    ).toEqual({ provider: 'google', model: 'gemini-4-neon' });
    expect(assistantChoiceOf(null)).toBeUndefined();
  });
});

describe('projectAiField', () => {
  it('saves the model picked, and shows the stored one again when that fails', async () => {
    const saved: (AiChoice | null)[] = [];
    let fail = false;
    const field = projectAiField(
      project({ provider: 'openai', model: 'my-own' }),
      (ai) => {
        saved.push(ai);
        return fail ? Promise.reject(new Error('offline')) : Promise.resolve();
      },
    );
    document.body.replaceChildren(field);
    const select = field.querySelector('select')!;
    expect(field.querySelector('label')!.textContent).toBe('AI model');
    // A model the list lacks still shows, under its provider.
    expect(select.value).toBe('openai:my-own');
    expect(
      [...select.querySelectorAll('optgroup')].map((group) => group.label),
    ).toEqual(['Anthropic', 'OpenAI', 'Google']);

    select.value = 'anthropic:claude-sonnet-5-5';
    select.dispatchEvent(new Event('change'));
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(saved).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet-5-5' },
      null,
    ]);

    fail = true;
    select.value = 'google:gemini-4-neon';
    select.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(select.value).toBe('openai:my-own');
  });

  it("offers the local server's models, and keeps one it no longer lists", () => {
    const field = projectAiField(
      project({ provider: 'local', model: 'llama3.2' }),
      () => Promise.resolve(),
      ['qwen3:8b'],
    );
    const select = field.querySelector('select')!;
    const local = [...select.querySelectorAll('optgroup')].at(-1)!;
    expect(local.label).toBe('On this computer');
    expect([...local.querySelectorAll('option')].map((o) => o.value)).toEqual([
      'local:qwen3:8b',
      'local:llama3.2',
    ]);
    expect(select.value).toBe('local:llama3.2');
  });
});
