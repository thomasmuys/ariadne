import type { Project, SavedPrompt } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  anyPromptFor,
  promptChoices,
  promptGroups,
  suggestedName,
} from './saved-prompts.ts';

const GAME = '00000000-0000-4000-8000-000000000001';
const SITE = '00000000-0000-4000-8000-000000000002';

let n = 0;
function prompt(name: string, projectId: string | null): SavedPrompt {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name,
    prompt: `${name}, please.`,
    projectId,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  };
}

const tests = prompt('Fix the failing tests', GAME);
const changelog = prompt('Write the changelog', null);
const deploy = prompt('Deploy', SITE);
const all = [deploy, tests, changelog];

describe('promptChoices', () => {
  it('offers the project’s own prompts, then shared ones, then Edit prompts', () => {
    expect(
      promptChoices(all, GAME).map(({ label, group, separator }) => ({
        label,
        group,
        separator,
      })),
    ).toEqual([
      { label: 'Fix the failing tests', group: 'This project' },
      { label: 'Write the changelog', group: 'All projects' },
      { label: 'Edit prompts…', separator: true },
    ]);
  });

  it('offers only shared prompts without a project', () => {
    expect(promptChoices(all, undefined).map((c) => c.label)).toEqual([
      'Write the changelog',
      'Edit prompts…',
    ]);
    expect(anyPromptFor(all, undefined)).toBe(true);
    expect(anyPromptFor([deploy], GAME)).toBe(false);
  });

  it('still lets prompts of other projects be edited', () => {
    expect(promptChoices([deploy], GAME)).toEqual([{ label: 'Edit prompts…' }]);
    expect(promptChoices([], GAME)).toEqual([]);
  });
});

describe('suggestedName', () => {
  it('takes the first line with text', () => {
    expect(suggestedName('\n  Fix the   failing tests\nthen push')).toBe(
      'Fix the failing tests',
    );
  });

  it('shortens a long line at a word', () => {
    const long =
      'Read every open issue labelled bug and write a short summary of each one for the weekly meeting';
    expect(suggestedName(long)).toBe(
      'Read every open issue labelled bug and write a short…',
    );
  });
});

describe('promptGroups', () => {
  it('lists shared prompts first, then each project with prompts', () => {
    const projects = [
      { id: GAME, name: 'Game' },
      { id: SITE, name: 'Site' },
      { id: '00000000-0000-4000-8000-000000000003', name: 'Empty' },
    ] as Project[];
    expect(
      promptGroups(all, projects).map((g) => [
        g.name,
        g.prompts.map((p) => p.name),
      ]),
    ).toEqual([
      ['All projects', ['Write the changelog']],
      ['Game', ['Fix the failing tests']],
      ['Site', ['Deploy']],
    ]);
  });
});
