import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunInstructions } from './session/session-text.ts';
import { fakeAcp, says } from './acp-stand-in.ts';
import { fakeCodex } from './codex-stand-in.ts';
import {
  assistant,
  create,
  dir,
  fakeClaude,
  givenInstructions,
  projectId,
  projects,
  settled,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const RULE = 'Always answer in British English.';

/** The project's instructions as `ProjectInstructionsStore.forRun` gives them. */
function instructionsOf(cut = false) {
  const asked: string[] = [];
  return {
    asked,
    instructions: (id: string): RunInstructions | undefined => {
      asked.push(id);
      return id === projectId ? givenInstructions(RULE, { cut }) : undefined;
    },
  };
}

const noClaude = fakeClaude(() => []);

describe('runs follow their project’s instructions', () => {
  it('gives Claude Code the project’s instructions after its own system prompt', async () => {
    const claude = fakeClaude(() => [
      assistant({ type: 'text', text: 'Done' }),
    ]);
    const { instructions, asked } = instructionsOf();
    const runs = create(claude, { instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    expect(claude.calls[0]?.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: RULE,
    });
    expect(asked).toEqual([projectId]);
    // The run shows the user's words, not the instructions.
    const texts = runs
      .read(id)
      .events.map((event) => ('text' in event ? event.text : ''));
    expect(texts.some((text) => text.includes(RULE))).toBe(false);
  });

  it('leaves Claude Code’s system prompt alone in a project with none', async () => {
    const claude = fakeClaude(() => [
      assistant({ type: 'text', text: 'Done' }),
    ]);
    const other = projects.create('Book', '', [dir]).id;
    const runs = create(claude, {
      instructions: instructionsOf().instructions,
    });
    await settled(
      runs,
      (
        await runs.start({
          projectId: other,
          prompt: 'Fix',
          permissionMode: 'acceptEdits',
        })
      ).id,
    );
    expect(claude.calls[0]?.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
    });
  });

  it('notes on the run when the instructions were cut', async () => {
    const claude = fakeClaude(() => [
      assistant({ type: 'text', text: 'Done' }),
    ]);
    const runs = create(claude, {
      instructions: instructionsOf(true).instructions,
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    expect(
      runs
        .read(id)
        .events.some(
          (event) =>
            event.kind === 'note' &&
            event.text.startsWith(
              'The project’s instructions are longer than 32 KB',
            ),
        ),
    ).toBe(true);
  });

  it('gives Codex the instructions as developer instructions, beside plan mode’s', async () => {
    const codex = fakeCodex(() => {});
    const runs = create(noClaude, {
      codex: {
        path: () => Promise.resolve('/found/codex'),
        spawn: codex.spawn,
      },
      instructions: instructionsOf().instructions,
    });
    await settled(
      runs,
      (
        await runs.start({
          projectId,
          prompt: 'Plan the jump',
          harness: 'codex',
          permissionMode: 'plan',
        })
      ).id,
    );
    const developer = codex.sent('thread/start')[0]?.params[
      'developerInstructions'
    ] as string;
    expect(developer.startsWith(`${RULE}\n\n`)).toBe(true);
    expect(developer).toContain('Only read and plan');
  });

  it('puts the instructions before an ACP agent’s first message only', async () => {
    const agent = fakeAcp((text, tools) => says(tools, `Did ${text}`));
    // Signed in to Google, as Gemini CLI's settings say.
    mkdirSync(join(dir, '.gemini'));
    writeFileSync(
      join(dir, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"oauth-personal"}}}',
    );
    writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '{"x":1}');
    const runs = create(noClaude, {
      acp: { find: agent.find, spawn: agent.spawn, home: dir },
      instructions: instructionsOf().instructions,
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      permissionMode: 'ask',
    });
    await settled(runs, id);
    await runs.reply(id, 'and the fall');
    await settled(runs, id);
    const prompts = agent
      .sent('session/prompt')
      .map((request) => request.params['prompt']);
    expect(prompts[0]).toEqual([
      {
        type: 'text',
        text: `${RULE}\n\nThe user's message:\n\nFix the jump`,
      },
    ]);
    // A reply resumes the session, which already has them.
    expect(prompts.at(-1)).toEqual([{ type: 'text', text: 'and the fall' }]);
  });
});
