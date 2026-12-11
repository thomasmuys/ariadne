// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Shell } from '../shell.ts';
import { createPageIconControl } from './page-icon-control.ts';
import { latestAnswer } from '../latest-answer.ts';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

const page = (id: string, title: string, icon = ''): Page => ({
  id,
  parentId: null,
  title,
  icon,
  position: 0,
  isTemplate: false,
  isDatabase: false,
  projectId: null,
  updatedAt: '2026-12-10T00:00:00.000Z',
});

/** A window with pages A and B, A open, and a host whose answers wait. */
function setup() {
  document.body.innerHTML = `
    <article id="page">
      <button id="add-page-icon">Add icon</button>
      <button id="page-icon" hidden></button>
    </article>`;
  const answers: {
    resolve: (page: Page) => void;
    reject: (error: Error) => void;
    params: { id: string; icon: string };
  }[] = [];
  const errors: unknown[] = [];
  const changed = vi.fn();
  const shell = {
    api: {
      call: (_method: string, params: { id: string; icon: string }) =>
        new Promise<Page>((resolve, reject) =>
          answers.push({ resolve, reject, params }),
        ),
    },
    run: (work: Promise<unknown>) =>
      void work.catch((error: unknown) => errors.push(error)),
    pages: [page(A, 'Design doc'), page(B, 'Notes')],
    pagesById: new Map<string, Page>(),
    current: { id: A },
    renames: latestAnswer(),
    renderTree: () => {
      shell.pagesById = new Map(shell.pages.map((p) => [p.id, p]));
      control.render();
    },
  };
  const control = createPageIconControl(shell as unknown as Shell, changed);
  shell.renderTree();
  const add = document.querySelector<HTMLButtonElement>('#add-page-icon')!;
  const icon = document.querySelector<HTMLButtonElement>('#page-icon')!;
  const pick = (name: string) =>
    document
      .querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!
      .click();
  const iconOf = (id: string) => shell.pagesById.get(id)?.icon;
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    shell,
    control,
    answers,
    errors,
    changed,
    add,
    icon,
    pick,
    iconOf,
    settle,
  };
}

describe('page icon control', () => {
  it('shows Add icon, then the icon at once, and keeps the keyboard there', async () => {
    const { add, icon, pick, iconOf, answers, changed, settle } = setup();
    expect(add.hidden).toBe(false);
    expect(icon.hidden).toBe(true);
    add.click();
    pick('Game');
    // Before the host answers.
    expect(iconOf(A)).toBe('🎮');
    expect(icon.hidden).toBe(false);
    expect(icon.textContent).toBe('🎮');
    expect(add.hidden).toBe(true);
    expect(document.activeElement).toBe(icon);
    expect(answers[0]?.params).toEqual({ id: A, icon: '🎮' });
    answers[0]!.resolve(page(A, 'Design doc', '🎮'));
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('puts the stored icon back when the host refuses', async () => {
    const { add, pick, iconOf, answers, errors, settle } = setup();
    add.click();
    pick('Game');
    answers[0]!.reject(new Error('Page not found'));
    await settle();
    expect(iconOf(A)).toBe('');
    expect(errors).toHaveLength(1);
  });

  it('keeps the latest change over an older answer and an older list', async () => {
    const { shell, control, add, icon, pick, iconOf, answers, settle } =
      setup();
    add.click();
    pick('Game');
    icon.click();
    pick('Launch');
    // A list the host sent before either change.
    shell.pages = control.withPending([
      page(A, 'Design doc'),
      page(B, 'Notes'),
    ]);
    shell.renderTree();
    expect(iconOf(A)).toBe('🚀');
    answers[0]!.resolve(page(A, 'Design doc', '🎮'));
    await settle();
    expect(iconOf(A)).toBe('🚀');
    // The second fails: back to what the host now holds.
    answers[1]!.reject(new Error('Offline'));
    await settle();
    expect(iconOf(A)).toBe('🎮');
  });

  it('gives the icon to the page the picker opened for', () => {
    const { shell, add, answers } = setup();
    add.click();
    expect(document.querySelector('.icon-picker')?.hasAttribute('hidden')).toBe(
      false,
    );
    // Another page opens: the picker closes rather than set its icon.
    shell.current = { id: B };
    shell.renderTree();
    expect(document.querySelector('.icon-picker')?.hasAttribute('hidden')).toBe(
      true,
    );
    expect(answers).toHaveLength(0);
  });
});
