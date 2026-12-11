// @vitest-environment happy-dom
import type { AgentRun, CloudReadiness, Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import type { RunsContext } from './parts/context.ts';
import { createNewRunForm } from './parts/new-run-form.ts';
import { continueCommand } from './parts/continue-here.ts';
import { cloudHint } from './state/cloud-text.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(readiness: CloudReadiness, { cloudRuns = false } = {}) {
  document.body.innerHTML = '';
  let project = {
    id: PROJECT,
    name: 'Game',
    folders: [{ path: '/work/game', missing: false }],
    identityId: null,
    cloudRuns,
  } as unknown as Project;
  let answer = readiness;
  const calls: { method: string; params: unknown }[] = [];
  const call = vi.fn(async (method: string, params?: unknown) => {
    calls.push({ method, params });
    await Promise.resolve();
    switch (method) {
      case 'runs.cloudReadiness':
        return answer;
      case 'runs.pushForCloud':
        answer = { ...readiness, unpushed: 0 } as CloudReadiness;
        return answer;
      case 'runs.models':
        return { models: [] };
      case 'projects.list':
        return [project];
      case 'projects.update':
        project = { ...project, ...(params as Partial<Project>) };
        return project;
      case 'runs.start':
        return { id: 'run' } as AgentRun;
      default:
        throw new Error(`unexpected ${method}`);
    }
  });
  const started = vi.fn();
  const context = {
    api: { call, onHostEvent: () => () => {}, watchRuns: () => {} },
    projects: () => [project],
    selectedProject: () => PROJECT,
    prompts: { items: [], onChange: () => {}, save: () => {}, edit: () => {} },
    onNotice: () => {},
    onError: (error: unknown) => {
      throw error;
    },
    connected: true,
    selected: undefined,
  } as unknown as RunsContext;
  const form = createNewRunForm({
    context,
    editProjects: () => {},
    openSettings: () => {},
    started,
  });
  document.body.append(form.element);
  form.fill({ projectId: PROJECT, prompt: 'Make the jump higher' });
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    form.element.querySelector<T>(selector)!;
  return { form, calls, started, q };
}

const READY: CloudReadiness = {
  state: 'ready',
  repository: 'ada/game',
  branch: 'main',
  unpushed: 2,
};

describe('Where on the new run form', () => {
  it('offers the cloud for a GitHub repository, asks once, then starts there', async () => {
    const t = setup(READY);
    await flush();
    const where = t.q<Picker>('.new-run-where');
    expect(where.closest('label')!.hidden).toBe(false);
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    expect(t.q('.new-run-queue').hidden).toBe(true);
    expect(t.q('.new-run-field:has(.new-run-mode)').hidden).toBe(true);
    expect(t.q('.new-run-where-hint').textContent).toContain(
      '2 commits on main are not on GitHub yet',
    );

    (t.form.element as HTMLFormElement).requestSubmit();
    await flush();
    const dialog = t.q('.dialog-backdrop');
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain('Your pages, tasks, mail');
    expect(t.calls.some((c) => c.method === 'runs.start')).toBe(false);

    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Send to the cloud')!
      .click();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'projects.update')?.params).toEqual(
      { id: PROJECT, cloudRuns: true },
    );
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Make the jump higher',
      harness: 'claude',
      where: 'cloud',
    });
    expect(t.started).toHaveBeenCalledOnce();

    // The yes is kept: the next cloud run asks nothing.
    t.q<HTMLTextAreaElement>('.new-run-prompt').value = 'Add a sound';
    (t.form.element as HTMLFormElement).requestSubmit();
    await flush();
    await flush();
    expect(dialog.hidden).toBe(true);
    expect(t.started).toHaveBeenCalledTimes(2);
  });

  it('sends a Codex run to Codex Cloud, naming OpenAI, and no other agent', async () => {
    // A yes for Claude Code is no yes for Codex: OpenAI is asked about apart.
    const t = setup(READY, { cloudRuns: true });
    await flush();
    const agent = t.q<Picker>('.new-run-harness');
    agent.value = 'codex';
    agent.dispatchEvent(new Event('change'));
    await flush();
    const where = t.q<Picker>('.new-run-where');
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    expect(t.q('.new-run-where-hint').textContent).toContain(
      'Works in a Codex Cloud thread from GitHub’s copy of ada/game',
    );

    (t.form.element as HTMLFormElement).requestSubmit();
    await flush();
    const dialog = t.q('.dialog-backdrop');
    expect(dialog.textContent).toContain('works in a Codex Cloud thread');
    expect(dialog.textContent).toContain('these go to OpenAI');
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Send to the cloud')!
      .click();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'projects.update')?.params).toEqual(
      { id: PROJECT, codexCloudRuns: true },
    );
    expect(t.calls.find((c) => c.method === 'runs.start')?.params).toEqual({
      projectId: PROJECT,
      prompt: 'Make the jump higher',
      harness: 'codex',
      where: 'cloud',
    });

    agent.value = 'gemini';
    agent.dispatchEvent(new Event('change'));
    await flush();
    expect(where.closest('label')!.hidden).toBe(true);
  });

  it('starts one cloud run when Start is pressed twice quickly', async () => {
    const t = setup(READY, { cloudRuns: true });
    await flush();
    const where = t.q<Picker>('.new-run-where');
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    (t.form.element as HTMLFormElement).requestSubmit();
    (t.form.element as HTMLFormElement).requestSubmit();
    await flush();
    await flush();
    expect(t.calls.filter((c) => c.method === 'runs.start')).toHaveLength(1);
    expect(t.started).toHaveBeenCalledOnce();
  });

  it('keeps the cloud chosen while the folder is asked about again', async () => {
    const t = setup(READY, { cloudRuns: true });
    await flush();
    const where = t.q<Picker>('.new-run-where');
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    t.form.fill({ projectId: PROJECT, prompt: 'Add a sound' });
    expect(where.closest('label')!.hidden).toBe(false);
    expect(t.q('.new-run-queue').hidden).toBe(true);
    await flush();
    expect(where.value).toBe('cloud');
  });

  it('does not start when the user says not now', async () => {
    const t = setup(READY);
    await flush();
    const where = t.q<Picker>('.new-run-where');
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    (t.form.element as HTMLFormElement).requestSubmit();
    await flush();
    [...t.q('.dialog-backdrop').querySelectorAll('button')]
      .find((b) => b.textContent === 'Not now')!
      .click();
    await flush();
    expect(t.calls.map((c) => c.method)).not.toContain('runs.start');
    expect(t.q('.dialog-backdrop').hidden).toBe(true);
  });

  it('pushes first when asked', async () => {
    const t = setup(READY, { cloudRuns: true });
    await flush();
    const where = t.q<Picker>('.new-run-where');
    where.value = 'cloud';
    where.dispatchEvent(new Event('change'));
    [...t.q('.new-run-where-hint').querySelectorAll('button')]
      .find((b) => b.textContent === 'Push first')!
      .click();
    await flush();
    await flush();
    expect(t.calls.map((c) => c.method)).toContain('runs.pushForCloud');
    expect(t.q('.new-run-where-hint').textContent).not.toContain(
      'not on GitHub',
    );
  });

  it('hides the choice, with its reason, for a folder not on GitHub', async () => {
    const t = setup({ state: 'unavailable', reason: 'Not on GitHub.' });
    await flush();
    expect(t.q('.new-run-where').closest('label')!.hidden).toBe(true);
    expect(t.q('.new-run-where-hint').textContent).toBe('Not on GitHub.');
  });
});

describe('cloudHint', () => {
  it('says what the cloud starts from', () => {
    expect(cloudHint(READY, 'computer')).toEqual({ text: '', push: false });
    const one = cloudHint({ ...READY, unpushed: 1 }, 'cloud');
    expect(one.text).toMatch(
      / 1 commit on main is not on GitHub yet, so the cloud won’t see it\.$/,
    );
    expect(one.push).toBe(true);
    expect(cloudHint({ ...READY, unpushed: null }, 'cloud')).toMatchObject({
      text: expect.stringMatching(
        /The branch main is not on GitHub yet, so the cloud starts from another one\.$/,
      ) as unknown,
      push: true,
    });
    expect(cloudHint({ ...READY, branch: null }, 'cloud').push).toBe(false);
    expect(cloudHint(undefined, 'cloud').text).toBe('');
  });
});

describe('continueCommand', () => {
  it('goes on with each agent’s cloud session its own way', () => {
    expect(
      continueCommand({ harness: 'claude', sessionId: 'session_01A' }),
    ).toBe('claude --teleport session_01A');
    expect(continueCommand({ harness: 'codex', sessionId: 'thread-1' })).toBe(
      'codex resume --cloud thread-1',
    );
  });
});
