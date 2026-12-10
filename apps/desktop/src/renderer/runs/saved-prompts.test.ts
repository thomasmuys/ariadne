// @vitest-environment happy-dom
import type { HostEvent, Project, SavedPrompt } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { createRunsView, RUN_KEY } from './runs-view.ts';

const GAME = '00000000-0000-4000-8000-000000000001';
const SITE = '00000000-0000-4000-8000-000000000002';

const projects = [
  { id: GAME, name: 'Game', folders: [{ path: '/work/game' }] },
  { id: SITE, name: 'Site', folders: [{ path: '/work/site' }] },
] as unknown as Project[];

let n = 0;
function prompt(name: string, projectId: string | null): SavedPrompt {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name,
    prompt: `${name}: the long version.`,
    projectId,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(saved: SavedPrompt[]) {
  document.body.innerHTML = '<section id="runs" hidden></section>';
  const root = document.querySelector<HTMLElement>('#runs')!;
  const state = { prompts: saved, refuse: undefined as string | undefined };
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  const changed = () =>
    emit({ type: 'event', event: 'prompts.changed', data: {} });
  const answer = (method: string, params: Record<string, unknown>) => {
    switch (method) {
      case 'runs.list':
        return [];
      case 'runs.models':
        return { models: [] };
      case 'runs.queueLimit':
        return { limit: 1 };
      case 'schedules.list':
        return [];
      case 'prompts.list':
        return state.prompts;
      case 'prompts.create': {
        if (state.refuse) throw new Error(`bad_request: ${state.refuse}`);
        const made = {
          ...prompt(String(params['name']), null),
          ...params,
        };
        state.prompts = [...state.prompts, made];
        setTimeout(changed);
        return made;
      }
      case 'prompts.rename':
      case 'prompts.delete':
        return null;
      default:
        throw new Error(`unexpected ${method}`);
    }
  };
  const api = {
    call: vi.fn(
      async (method: string, params: Record<string, unknown> = {}) => {
        calls.push({ method, params });
        await Promise.resolve();
        return answer(method, params);
      },
    ),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchRuns: vi.fn(),
  };
  const notices: string[] = [];
  const view = createRunsView({
    root,
    api: api as never,
    projects: () => projects,
    selectedProject: () => GAME,
    editProjects: vi.fn(),
    openQueueSettings: vi.fn(),
    onNotice: (text) => notices.push(text),
    onError: (error) => {
      throw error;
    },
  });
  view.setConnected(true);
  const q = <T extends Element = HTMLElement>(selector: string) =>
    root.querySelector<T & HTMLElement>(selector)!;
  return { root, view, calls, state, notices, q, changed };
}

/** The open Prompts menu's entries, grouped as shown. */
const menuText = (t: ReturnType<typeof setup>) =>
  [...t.q('.prompt-menu').children].map((child) =>
    child.getAttribute('role') === 'separator' ? '—' : child.textContent,
  );

const pick = (t: ReturnType<typeof setup>, label: string) =>
  [...t.root.querySelectorAll<HTMLElement>('.prompt-menu [role=menuitem]')]
    .find((item) => item.textContent === label)!
    .click();

beforeEach(() => {
  localStorage.removeItem(RUN_KEY);
  // happy-dom has no editing commands; the form then sets the value itself.
  document.execCommand = () => false;
});

describe('saved prompts in Agent runs', () => {
  it('fills What to do in New run with a prompt picked from Prompts', async () => {
    const t = setup([
      prompt('Changelog', null),
      prompt('Deploy', SITE),
      prompt('Fix the tests', GAME),
    ]);
    await t.view.show();
    await flush();
    const input = t.q<HTMLTextAreaElement>('.new-run .new-run-prompt');
    input.value = 'Something I typed';
    t.q<HTMLButtonElement>('.new-run .prompt-menu-button').click();
    expect(menuText(t)).toEqual([
      'This projectFix the tests',
      'All projectsChangelog',
      '—',
      'Edit prompts…',
    ]);
    pick(t, 'Fix the tests');
    expect(input.value).toBe('Fix the tests: the long version.');
    expect(document.activeElement).toBe(input);
    expect(t.q('.prompt-menu').hidden).toBe(true);
  });

  it('offers a prompt saved in New run in a new schedule', async () => {
    const t = setup([]);
    await t.view.show();
    await flush();
    const menuButton = t.q<HTMLButtonElement>('.new-run .prompt-menu-button');
    expect(menuButton.disabled).toBe(true);
    t.q<HTMLTextAreaElement>('.new-run .new-run-prompt').value =
      '\n  Run the tests and fix what fails.\nThen push.';
    t.q<HTMLButtonElement>('.new-run .prompt-save').click();
    const dialog = t
      .q('.save-prompt')
      .closest<HTMLElement>('.dialog-backdrop')!;
    expect(dialog.hidden).toBe(false);
    const name = t.q<HTMLInputElement>('.save-prompt-name');
    expect(name.value).toBe('Run the tests and fix what fails.');
    expect(document.activeElement).toBe(name);
    expect(t.q<Picker>('.save-prompt-scope').value).toBe(GAME);
    t.q<Picker>('.save-prompt-scope').value = '';
    name.value = 'Fix the tests';
    t.q<HTMLFormElement>('.save-prompt').requestSubmit();
    await flush();
    await flush();
    expect(t.calls.find((c) => c.method === 'prompts.create')?.params).toEqual({
      name: 'Fix the tests',
      prompt: 'Run the tests and fix what fails.\nThen push.',
      projectId: null,
    });
    expect(dialog.hidden).toBe(true);
    expect(t.notices).toEqual(['Saved the prompt Fix the tests.']);
    expect(menuButton.disabled).toBe(false);

    t.q<HTMLButtonElement>('.runs-schedules').click();
    await flush();
    t.q<HTMLButtonElement>('.schedule-new').click();
    t.q<HTMLButtonElement>('.schedule-form .prompt-menu-button').click();
    pick(t, 'Fix the tests');
    expect(
      t.q<HTMLTextAreaElement>('.schedule-form .new-run-prompt').value,
    ).toBe('Run the tests and fix what fails.\nThen push.');
  });

  it('keeps the dialog open with the reason when a name is refused', async () => {
    const t = setup([prompt('Fix the tests', GAME)]);
    await t.view.show();
    await flush();
    t.state.refuse = 'There is already a prompt named Fix the tests.';
    t.q<HTMLTextAreaElement>('.new-run .new-run-prompt').value = 'Again';
    t.q<HTMLButtonElement>('.new-run .prompt-save').click();
    t.q<HTMLInputElement>('.save-prompt-name').value = 'Fix the tests';
    t.q<HTMLFormElement>('.save-prompt').requestSubmit();
    await flush();
    expect(t.q('.save-prompt-problem').textContent).toBe(
      'There is already a prompt named Fix the tests.',
    );
    expect(
      t.q('.save-prompt').closest<HTMLElement>('.dialog-backdrop')!.hidden,
    ).toBe(false);
    // An empty field asks for something to save instead of a dialog.
    t.q<HTMLButtonElement>('.save-prompt button:not(.primary)').click();
    t.q<HTMLTextAreaElement>('.new-run .new-run-prompt').value = '  ';
    t.q<HTMLButtonElement>('.new-run .prompt-save').click();
    expect(t.notices).toEqual([
      'Write what to do first, then save it as a prompt.',
    ]);
  });

  it('renames and deletes prompts in Edit prompts, never under the user', async () => {
    const shared = prompt('Changelog', null);
    const tests = prompt('Fix the tests', GAME);
    const t = setup([shared, tests]);
    await t.view.show();
    await flush();
    t.q<HTMLButtonElement>('.new-run .prompt-menu-button').click();
    pick(t, 'Edit prompts…');
    const groups = () =>
      [...t.root.querySelectorAll('.edit-prompts-group')].map((group) => [
        group.querySelector('h3')?.textContent,
        [...group.querySelectorAll<HTMLInputElement>('input')].map(
          (input) => input.value,
        ),
      ]);
    expect(groups()).toEqual([
      ['All projects', ['Changelog']],
      ['Game', ['Fix the tests']],
    ]);

    const nameInput = t.q<HTMLInputElement>('.edit-prompt-name');
    nameInput.focus();
    nameInput.value = 'Weekly changelog';
    // A change from elsewhere waits while the user is in the list.
    t.state.prompts = [tests];
    t.changed();
    await flush();
    expect(groups()).toHaveLength(2);
    nameInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(t.calls.find((c) => c.method === 'prompts.rename')?.params).toEqual({
      id: shared.id,
      name: 'Weekly changelog',
    });
    t.q<HTMLButtonElement>('.edit-prompts .dialog-actions button').focus();
    expect(groups()).toEqual([['Game', ['Fix the tests']]]);

    const remove = t.q<HTMLButtonElement>('.edit-prompt-row button');
    expect(remove.getAttribute('aria-label')).toBe('Delete Fix the tests');
    remove.click();
    expect(t.calls.some((c) => c.method === 'prompts.delete')).toBe(false);
    remove.click();
    expect(t.calls.find((c) => c.method === 'prompts.delete')?.params).toEqual({
      id: tests.id,
    });
  });

  it('closes its dialogs when the view is left', async () => {
    const t = setup([prompt('Changelog', null)]);
    await t.view.show();
    await flush();
    t.q<HTMLButtonElement>('.new-run .prompt-menu-button').click();
    pick(t, 'Edit prompts…');
    const dialog = t
      .q('.edit-prompts')
      .closest<HTMLElement>('.dialog-backdrop')!;
    expect(dialog.hidden).toBe(false);
    t.view.hide();
    expect(dialog.hidden).toBe(true);
  });
});
