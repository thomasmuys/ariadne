// @vitest-environment happy-dom
import type { AgentRun, ProjectInstructions, Told } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeInstructions } from '../project-instructions/fake-instructions.ts';
import {
  flush,
  makeRun,
  PROJECT,
  resetClock,
  RUN,
  setup,
} from './runs-test-setup.ts';

const PAGE = '00000000-0000-4000-8000-0000000000d1';

const told = (digest: string | null, files: string[] = []): Told => ({
  at: '2026-12-09T09:00:00.000Z',
  instructions:
    digest === null
      ? null
      : {
          pageId: PAGE,
          versionId: 4,
          versionAt: '2026-12-09T08:59:00.000Z',
          chars: 1_200,
          cut: false,
          digest,
        },
  memory: null,
  files,
});

const now = (digest: string | null): ProjectInstructions => ({
  projectId: PROJECT,
  pageId: digest === null ? null : PAGE,
  chars: 10,
  level: 'ok',
  followed: digest !== null,
  fileOnly: false,
  digest,
});

async function shown(run: AgentRun, digest: string | null) {
  const instructions = fakeInstructions();
  const openVersion = vi.fn();
  const t = setup({
    run,
    toldLinks: { instructions: instructions.follower, openVersion },
  });
  instructions.tell(now(digest));
  await t.view.show();
  await flush();
  return { ...t, instructions, openVersion };
}

describe('What it was told', () => {
  beforeEach(resetClock);

  it('lists the instructions’ version and the files, opening that version', async () => {
    const t = await shown(
      makeRun({ told: told('a', ['CLAUDE.md', 'AGENTS.md']) }),
      'a',
    );
    const toggle = t.q<HTMLButtonElement>('.run-told-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(t.q('.run-told').hidden).toBe(true);
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const text = t.q('.run-told').textContent;
    expect(text).toContain('Project instructions');
    expect(text).toContain('1,200 characters');
    expect(text).toContain(
      'CLAUDE.md, AGENTS.md: the agent reads these itself.',
    );
    t.q<HTMLButtonElement>('.run-told button').click();
    expect(t.openVersion).toHaveBeenCalledWith(PAGE, 4);
    // Nothing changed: no notice.
    expect(t.q('.run-told-changed').hidden).toBe(true);
  });

  it('says when a run from before recorded nothing, or had no instructions', async () => {
    let t = await shown(makeRun(), 'a');
    expect(t.q('.run-told').textContent).toContain(
      'started before Ariadne kept one',
    );
    expect(t.q('.run-told-changed').hidden).toBe(true);
    t = await shown(makeRun({ told: told(null) }), null);
    expect(t.q('.run-told').textContent).toContain(
      'the project had no instructions',
    );
  });

  it('offers the new version to a working run, and sends it', async () => {
    const t = await shown(makeRun({ told: told('a') }), 'b');
    const notice = t.q('.run-told-changed');
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain(
      'Instructions changed since this run started.',
    );
    const send = [...notice.querySelectorAll('button')][0]!;
    expect(send.textContent).toBe('Send the new version');
    // The host's answer: the run has them now.
    t.state.run = makeRun({ told: told('b') });
    send.focus();
    send.click();
    expect(send.textContent).toBe('Sending…');
    await flush();
    expect(t.calls).toContainEqual({
      method: 'runs.sendInstructions',
      params: { id: RUN },
    });
    expect(notice.hidden).toBe(true);
    // The keyboard went to What it was told, not the page.
    expect(document.activeElement).toBe(t.q('.run-told-toggle'));
  });

  it('dismisses this change, and offers again after another', async () => {
    const t = await shown(makeRun({ told: told('a') }), 'b');
    const dismiss = [
      ...t.q('.run-told-changed').querySelectorAll('button'),
    ][1]!;
    dismiss.click();
    await flush();
    expect(t.calls.some((c) => c.method === 'runs.dismissInstructions')).toBe(
      true,
    );
    expect(t.q('.run-told-changed').hidden).toBe(true);
    // Dismissed, it can still be sent from What it was told.
    const later = t.q('.run-told-later');
    expect(later.hidden).toBe(false);
    later.querySelector('button')!.click();
    await flush();
    expect(t.calls).toContainEqual({
      method: 'runs.sendInstructions',
      params: { id: RUN },
    });
    t.instructions.tell(now('c'));
    expect(t.q('.run-told-changed').hidden).toBe(false);
  });

  it('holds Send while the run waits for an answer', async () => {
    const t = await shown(makeRun({ status: 'waiting', told: told('a') }), 'b');
    expect(t.q('.run-told-changed').textContent).toContain(
      'Answer its question first',
    );
    const send = t.q<HTMLButtonElement>('.run-told-changed button');
    expect(send.disabled).toBe(true);
  });

  it('closes What it was told on Escape, back to its toggle', async () => {
    const t = await shown(makeRun({ told: told('a') }), 'a');
    const toggle = t.q<HTMLButtonElement>('.run-told-toggle');
    toggle.click();
    const panel = t.q('.run-told');
    expect(panel.hidden).toBe(false);
    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it('tells a working run its instructions were removed', async () => {
    const t = await shown(makeRun({ told: told('a') }), null);
    expect(t.q('.run-told-changed').textContent).toContain('were removed');
    expect(t.q('.run-told-changed button').textContent).toBe(
      'Tell it they were removed',
    );
  });

  it('offers nothing to a run that stopped working', async () => {
    const t = await shown(makeRun({ status: 'done', told: told('a') }), 'b');
    expect(t.q('.run-told-changed').hidden).toBe(true);
  });

  it('asks for the project’s instructions when the window doesn’t know them', async () => {
    const instructions = fakeInstructions();
    const t = setup({
      run: makeRun({ told: told('a') }),
      toldLinks: { instructions: instructions.follower, openVersion: vi.fn() },
    });
    await t.view.show();
    await flush();
    expect(instructions.loaded).toEqual([PROJECT]);
    expect(t.q('.run-told-changed').hidden).toBe(true);
    instructions.tell(now('b'));
    expect(t.q('.run-told-changed').hidden).toBe(false);
  });
});
