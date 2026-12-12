import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { instructionsChanged, type AgentRun } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { fakeAcp, says } from './acp-stand-in.ts';
import {
  assistant,
  create,
  dir,
  fakeClaude,
  folder,
  givenInstructions,
  projectId,
  settled,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';
import type { RunInstructions } from './session/session-text.ts';
import { NOT_WORKING_TEXT, WAITING_TEXT } from './session/send-instructions.ts';
import { CHANGED_TEXT, REMOVED_TEXT, SENT_TEXT } from './session/told.ts';

useRunsFixture();

/** Instructions the test can change while runs work. */
function changing() {
  let now: RunInstructions | undefined = givenInstructions(
    'Use British English.',
  );
  return {
    set: (next: RunInstructions | undefined) => (now = next),
    instructions: (id: string) => (id === projectId ? now : undefined),
  };
}

const SECOND = givenInstructions('Use metric units.', { digest: 'second' });

/** A Claude Code stand-in whose first turn waits until released. */
function heldClaude() {
  let started: () => void = () => {};
  const working = new Promise<void>((resolve) => (started = resolve));
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const seen: string[] = [];
  const claude = fakeClaude(async function* (text) {
    seen.push(text);
    if (seen.length === 1) {
      started();
      await gate;
    }
    yield assistant({ type: 'text', text: 'ok' });
  });
  return { claude, working, release, seen };
}

const notes = (runs: ReturnType<typeof create>, id: string) =>
  runs
    .read(id)
    .events.flatMap((event) => (event.kind === 'note' ? [event.text] : []));

const userTexts = (runs: ReturnType<typeof create>, id: string) =>
  runs
    .read(id)
    .events.flatMap((event) => (event.kind === 'user' ? [event.text] : []));

describe('what a run was told', () => {
  it('records the instructions’ version and the repository files the agent reads', async () => {
    mkdirSync(join(folder, '.git'), { recursive: true });
    writeFileSync(join(folder, 'CLAUDE.md'), '# Rules');
    writeFileSync(join(folder, 'AGENTS.md'), '# Rules');
    writeFileSync(join(folder, 'GEMINI.md'), '# Rules');
    const runs = create(
      fakeClaude(() => [assistant({ type: 'text', text: 'Done' })]),
      { instructions: changing().instructions },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    const run = await settled(runs, id);
    expect(run.told).toMatchObject({
      instructions: { versionId: 1, digest: 'first', cut: false },
      memory: null,
      // Claude Code reads AGENTS.md only where there is no CLAUDE.md.
      files: ['CLAUDE.md'],
    });
    expect(run.toldDismissed).toBeNull();
  });

  it('records no instructions for a project with none', async () => {
    const runs = create(
      fakeClaude(() => [assistant({ type: 'text', text: 'Done' })]),
      { instructions: () => undefined },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).told).toMatchObject({
      instructions: null,
      files: [],
    });
  });
});

describe('Send the new version', () => {
  it('sends a working run the changed instructions as a message, shown as a note', async () => {
    const given = changing();
    const held = heldClaude();
    const runs = create(held.claude, { instructions: given.instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    await held.working;
    given.set(SECOND);
    const working = runs.get(id);
    expect(instructionsChanged(working, 'second')).toBe(true);
    const sent = await runs.sendInstructions(id);
    expect(sent.told?.instructions?.digest).toBe('second');
    expect(instructionsChanged(sent, 'second')).toBe(false);
    held.release();
    await settled(runs, id);
    expect(held.seen[1]).toContain('From now on, follow this version');
    expect(held.seen[1]).toContain('Use metric units.');
    expect(notes(runs, id)).toContain(SENT_TEXT);
    // The stream shows the note, not the instructions as the user's words.
    expect(userTexts(runs, id)).toEqual(['Fix the jump']);
  });

  it('tells a working run its instructions were removed', async () => {
    const given = changing();
    const held = heldClaude();
    const runs = create(held.claude, { instructions: given.instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    await held.working;
    given.set(undefined);
    expect(instructionsChanged(runs.get(id), null)).toBe(true);
    const sent = await runs.sendInstructions(id);
    expect(sent.told?.instructions).toBeNull();
    held.release();
    await settled(runs, id);
    expect(held.seen[1]).toContain('removed this project’s instructions');
    expect(notes(runs, id)).toContain(REMOVED_TEXT);
  });

  it('waits for the answer to a question before sending, never declining it', async () => {
    const given = changing();
    let answer: unknown;
    const claude = fakeClaude(async function* (_text, options) {
      answer = await options.canUseTool!('Bash', { command: 'deploy' }, {
        signal: new AbortController().signal,
      } as Parameters<NonNullable<typeof options.canUseTool>>[2]);
      yield assistant({ type: 'text', text: 'ok' });
    });
    const runs = create(claude, { instructions: given.instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Deploy',
      permissionMode: 'ask',
    });
    await until(runs, () => runs.get(id).status === 'waiting');
    given.set(SECOND);
    await expect(runs.sendInstructions(id)).rejects.toThrow(WAITING_TEXT);
    expect(runs.get(id).status).toBe('waiting');
    expect(answer).toBeUndefined();
    await runs.stop(id);
  });

  it('dismisses one change, and offers again after the next', async () => {
    const given = changing();
    const held = heldClaude();
    const runs = create(held.claude, { instructions: given.instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    await held.working;
    const dismissed = runs.dismissInstructions(id, 'second');
    expect(dismissed.toldDismissed).toBe('second');
    expect(instructionsChanged(dismissed, 'second')).toBe(false);
    expect(instructionsChanged(dismissed, 'third')).toBe(true);
    held.release();
    await settled(runs, id);
  });

  it('refuses a run that is no longer working: its next reply takes them', async () => {
    const given = changing();
    const claude = fakeClaude(() => [assistant({ type: 'text', text: 'ok' })]);
    const runs = create(claude, { instructions: given.instructions });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      permissionMode: 'acceptEdits',
    });
    const done: AgentRun = await settled(runs, id);
    given.set(SECOND);
    // Done runs don't offer it.
    expect(instructionsChanged(done, 'second')).toBe(false);
    await expect(runs.sendInstructions(id)).rejects.toThrow(NOT_WORKING_TEXT);
    // Claude Code takes the new version through its system prompt.
    await runs.reply(id, 'And the fall');
    const replied = await settled(runs, id);
    expect(claude.calls[1]?.systemPrompt).toMatchObject({
      append: 'Use metric units.',
    });
    expect(replied.told?.instructions?.digest).toBe('second');
    expect(notes(runs, id)).toContain(CHANGED_TEXT);
  });

  it('puts changed instructions before an ACP agent’s reply, once', async () => {
    const agent = fakeAcp((text, tools) => says(tools, 'ok'));
    mkdirSync(join(dir, '.gemini'));
    writeFileSync(
      join(dir, '.gemini', 'settings.json'),
      '{"security":{"auth":{"selectedType":"oauth-personal"}}}',
    );
    writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '{"x":1}');
    const given = changing();
    const runs = create(
      fakeClaude(() => []),
      {
        acp: { find: agent.find, spawn: agent.spawn, home: dir },
        instructions: given.instructions,
      },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'gemini',
      permissionMode: 'ask',
    });
    await settled(runs, id);
    given.set(SECOND);
    await runs.reply(id, 'and the fall');
    await settled(runs, id);
    await runs.reply(id, 'and the landing');
    await settled(runs, id);
    const prompts = agent
      .sent('session/prompt')
      .map(
        (request) => (request.params['prompt'] as { text: string }[])[0]!.text,
      );
    expect(prompts[1]).toContain('From now on, follow this version');
    expect(prompts[1]).toMatch(
      /Use metric units\.\n\nThe user's message:\n\nand the fall$/,
    );
    expect(prompts[2]).toBe('and the landing');
    expect(runs.get(id).told?.instructions?.digest).toBe('second');
  });
});
