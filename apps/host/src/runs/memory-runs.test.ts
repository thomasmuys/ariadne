import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MemoriesPrompt } from '../project-context/memory.ts';
import { fakeAcp, says } from './acp-stand-in.ts';
import {
  assistant,
  create,
  dir,
  fakeClaude,
  givenInstructions,
  projectId,
  settled,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const RULE = 'Always answer in British English.';
const MINE = '<memory>Likes short answers</memory>';
const PROJECT = '<project-memory>Tests need xvfb-run</project-memory>';

/** A page as an agent got it, for stand-ins. */
const told = (pageId: string) => ({
  pageId,
  versionId: 3,
  versionAt: '2026-12-12T08:00:00.000Z',
  chars: 20,
  cut: false,
});
const MINE_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const PROJECT_ID = '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f';

/** Both Memory pages as `ProjectMemoryStore.forPrompt` gives them. */
function memoriesOf(asked: (string | null)[] = []) {
  return (id: string | null): MemoriesPrompt => {
    asked.push(id);
    return {
      personal: { text: MINE, told: told(MINE_ID) },
      project:
        id === projectId
          ? { text: PROJECT, told: told(PROJECT_ID) }
          : undefined,
    };
  };
}

describe('runs keep both Memory pages in mind', () => {
  it('gives Claude Code the instructions and both Memory pages, and records them', async () => {
    const claude = fakeClaude(() => [
      assistant({ type: 'text', text: 'Done' }),
    ]);
    const asked: (string | null)[] = [];
    const runs = create(claude, {
      instructions: () => givenInstructions(RULE),
      memories: memoriesOf(asked),
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(claude.calls[0]?.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: `${RULE}\n\n${MINE}\n\n${PROJECT}`,
    });
    expect(asked).toEqual([projectId]);
    expect(run.told).toMatchObject({
      instructions: { digest: 'first' },
      memory: { pageId: MINE_ID, versionId: 3 },
      projectMemory: { pageId: PROJECT_ID, versionId: 3 },
    });
  });

  it('sends the Memory pages in a project with no instructions', async () => {
    const claude = fakeClaude(() => [
      assistant({ type: 'text', text: 'Done' }),
    ]);
    const runs = create(claude, { memories: memoriesOf() });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(claude.calls[0]?.systemPrompt).toMatchObject({
      append: `${MINE}\n\n${PROJECT}`,
    });
    expect(run.told).toMatchObject({ instructions: null });
  });

  it('puts both Memory pages before an ACP agent’s first message', async () => {
    const agent = fakeAcp((text, tools) => says(tools, `Did ${text}`));
    mkdirSync(join(dir, '.gemini'));
    writeFileSync(
      join(dir, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"oauth-personal"}}}',
    );
    writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '{"x":1}');
    const runs = create(
      fakeClaude(() => []),
      {
        acp: { find: agent.find, spawn: agent.spawn, home: dir },
        memories: memoriesOf(),
      },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      permissionMode: 'ask',
    });
    await settled(runs, id);
    expect(agent.sent('session/prompt')[0]?.params['prompt']).toEqual([
      {
        type: 'text',
        text: `${MINE}\n\n${PROJECT}\n\nThe user's message:\n\nFix the jump`,
      },
    ]);
  });
});
