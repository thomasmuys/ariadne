// @vitest-environment happy-dom
import type { NoticeAction } from '../notice.ts';
import type { ProjectRepositoryInstructions } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepingFocus } from '../dom.ts';
import type { ProjectSettingsContext } from '../project-settings/group.ts';
import { testProject } from '../project-settings/fake-projects-host.ts';
import { fakeInstructions } from './fake-instructions.ts';
import { repositoryInstructionsGroup } from './repository-group.ts';
import { saveText } from './save-agents-dialog.ts';

const GAME = testProject('Game', {
  folders: [{ path: '/code/game', missing: false }],
});

const repositories = (
  follow: 'ask' | 'yes' | 'no' = 'ask',
): ProjectRepositoryInstructions => ({
  projectId: GAME.id,
  repositories: [
    {
      root: '/code/game',
      name: 'game',
      files: ['AGENTS.md'],
      chars: 10,
      preview: 'Use tabs.',
      follow,
    },
  ],
});

function setup() {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const instructions = fakeInstructions();
  const notices: { text: string; action?: NoticeAction }[] = [];
  const errors: unknown[] = [];
  const call = vi.fn((method: string, params: unknown) => {
    void params;
    if (method === 'projects.instructionsFile')
      return Promise.resolve({ path: '/code/game/AGENTS.md', how: 'add' });
    if (method === 'projects.useRepositoryFileOnly') return Promise.resolve({});
    return Promise.resolve({ path: '/code/game/AGENTS.md', how: 'add' });
  });
  const context = {
    api: { call } as never,
    instructions: instructions.follower,
    repositories: instructions.repositories,
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push(action ? { text, action } : { text }),
    onError: (error: unknown) => errors.push(error),
    redraw: () => draw(),
  } as unknown as ProjectSettingsContext;
  const part = repositoryInstructionsGroup.mount(context);
  // As Settings draws its groups: the keyboard stays on its control.
  const draw = () =>
    keepingFocus(root, () => root.replaceChildren(...part.draw(GAME)));
  part.show?.();
  draw();
  return { root, instructions, notices, errors, call, part };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => document.body.replaceChildren());

describe('Settings › Projects › Repository instructions', () => {
  it('lists each repository’s files, not followed until answered, and follows on a tick', async () => {
    const t = setup();
    expect(t.root.textContent).toContain('Looking at the repositories…');
    t.instructions.tellRepositories(repositories());
    expect(
      t.root.querySelector('.repository-instructions .hint')?.textContent,
    ).toBe('AGENTS.md · Not answered yet: not followed');
    const box = t.root.querySelector<HTMLInputElement>(
      'input[data-focus-key="follow:/code/game"]',
    )!;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(t.instructions.followed).toEqual([
      { projectId: GAME.id, root: '/code/game', follow: true },
    ]);
    expect(t.notices.at(-1)?.text).toBe('Chats follow game’s instructions.');
    expect(
      t.root.querySelector<HTMLInputElement>(
        'input[data-focus-key="follow:/code/game"]',
      )!.checked,
    ).toBe(true);
  });

  it('asks before saving as AGENTS.md, then uses the file only, with Undo', async () => {
    const t = setup();
    t.instructions.tellRepositories(repositories());
    const save = t.root.querySelector<HTMLButtonElement>(
      'button[data-focus-key="save:/code/game"]',
    )!;
    save.focus();
    save.click();
    // Busy while it asks, so a second press opens no second box.
    expect(save.disabled).toBe(true);
    expect(save.textContent).toBe('Saving…');
    await settle();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(
      saveText({ path: '/code/game/AGENTS.md', how: 'add' }),
    );
    expect(t.call).not.toHaveBeenCalledWith(
      'projects.saveInstructionsFile',
      expect.anything(),
    );
    const confirm = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save',
    )!;
    confirm.click();
    await settle();
    await settle();
    const params = { projectId: GAME.id, root: '/code/game' };
    expect(t.call).toHaveBeenCalledWith(
      'projects.saveInstructionsFile',
      params,
    );
    expect(t.instructions.followed.at(-1)).toEqual({ ...params, follow: true });
    expect(t.call).toHaveBeenCalledWith('projects.useRepositoryFileOnly', {
      projectId: GAME.id,
      fileOnly: true,
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect((document.activeElement as HTMLElement).dataset.focusKey).toBe(
      'save:/code/game',
    );
    const notice = t.notices.at(-1)!;
    expect(notice.text).toBe('Saved the instructions to /code/game/AGENTS.md.');
    notice.action?.run();
    await settle();
    await settle();
    expect(t.call).toHaveBeenCalledWith(
      'projects.undoInstructionsFile',
      params,
    );
    expect(t.call).toHaveBeenLastCalledWith('projects.useRepositoryFileOnly', {
      projectId: GAME.id,
      fileOnly: false,
    });
    // Not asked before the save: asked again after Undo.
    expect(t.instructions.followed.at(-1)).toEqual({
      ...params,
      follow: null,
    });
  });

  it('cancels the save with Escape, writing nothing', async () => {
    const t = setup();
    t.instructions.tellRepositories(repositories('yes'));
    t.root
      .querySelector<HTMLButtonElement>(
        'button[data-focus-key="save:/code/game"]',
      )!
      .click();
    await settle();
    document
      .querySelector('.dialog-backdrop')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(t.call).toHaveBeenCalledTimes(1);
  });

  it('says what each save does to the file', () => {
    expect(saveText({ path: '/r/AGENTS.md', how: 'create' })).toBe(
      'Ariadne makes /r/AGENTS.md with the project’s instructions.',
    );
    expect(saveText({ path: '/r/AGENTS.md', how: 'replace' })).toContain(
      'replaces the instructions it saved',
    );
  });

  it('offers the file only once a repository with files is followed', () => {
    const t = setup();
    t.instructions.tell({
      projectId: GAME.id,
      pageId: null,
      chars: 0,
      level: 'ok',
      followed: false,
      fileOnly: false,
      digest: null,
    });
    t.instructions.tellRepositories(repositories('ask'));
    const box = () =>
      t.root.querySelector<HTMLInputElement>('#project-settings-file-only')!;
    expect(box().disabled).toBe(true);
    t.instructions.tellRepositories(repositories('yes'));
    expect(box().disabled).toBe(false);
  });
});
