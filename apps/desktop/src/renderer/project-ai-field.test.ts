// @vitest-environment happy-dom
import type { AiChoice, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { useConnectionNames } from './connection-names.ts';
import type { Picker } from './picker/picker.ts';
import { projectAiField } from './project-ai-field.ts';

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

const groups = (picker: Picker) => [
  ...new Set(picker.choices.flatMap((c) => (c.group ? [c.group] : []))),
];
const shown = (picker: Picker) =>
  picker.querySelector('.picker-text')!.textContent;

describe('projectAiField', () => {
  afterEach(() => useConnectionNames({}));

  it('saves the model picked, and shows the stored one again when that fails', async () => {
    const saved: (AiChoice | null)[] = [];
    let fail = false;
    const field = projectAiField(
      project({ provider: 'claude', model: 'claude-future-6' }),
      (ai) => {
        saved.push(ai);
        return fail ? Promise.reject(new Error('offline')) : Promise.resolve();
      },
    );
    document.body.replaceChildren(field);
    const picker = field.querySelector<Picker>('.project-ai-model')!;
    expect(field.querySelector('label')!.textContent).toBe('AI model');
    // A model the list lacks still shows, under its connection.
    expect(picker.value).toBe('claude:claude-future-6');
    expect(shown(picker)).toBe('claude-future-6 · Claude Code');
    expect(groups(picker)).toEqual(['Claude Code']);

    picker.value = 'claude:claude-sonnet-5-5';
    picker.dispatchEvent(new Event('change'));
    picker.value = '';
    picker.dispatchEvent(new Event('change'));
    expect(saved).toEqual([
      { provider: 'claude', model: 'claude-sonnet-5-5' },
      null,
    ]);

    fail = true;
    picker.value = 'claude:claude-haiku-5-5';
    picker.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(picker.value).toBe('claude:claude-future-6');
  });

  it("offers the local server's models, and keeps one it no longer lists", () => {
    const field = projectAiField(
      project({ provider: 'local', model: 'llama3.2' }),
      () => Promise.resolve(),
      ['qwen3:8b'],
    );
    const picker = field.querySelector<Picker>('.project-ai-model')!;
    expect(
      picker.choices
        .filter((c) => c.group === 'Local model server')
        .map((c) => c.value),
    ).toEqual(['local:qwen3:8b', 'local:llama3.2']);
    expect(picker.value).toBe('local:llama3.2');
  });

  it('shows a renamed connection at once, keeping what is picked', () => {
    const field = projectAiField(
      project({ provider: 'claude', model: 'claude-opus-5-5' }),
      () => Promise.resolve(),
    );
    document.body.replaceChildren(field);
    const picker = field.querySelector<Picker>('.project-ai-model')!;
    picker.value = 'claude:claude-haiku-5-5';
    useConnectionNames({ claude: 'Work Claude' });
    expect(groups(picker)).toEqual(['Work Claude']);
    expect(picker.value).toBe('claude:claude-haiku-5-5');
    expect(shown(picker)).toBe('Claude Haiku 5.5 · Work Claude');
  });
});
