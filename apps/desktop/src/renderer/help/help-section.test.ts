// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GuideBundle } from '../../help/guide.ts';
import { createCommandRegistry } from '../commands/registry.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import { helpSection, openHelp } from './help-section.ts';

const GUIDE: GuideBundle = {
  images: {},
  pages: [
    {
      path: 'use/pages',
      title: 'Pages',
      group: 'Use Ariadne',
      label: 'Pages',
      blocks: [
        { tag: 'h1', id: 'pages', children: ['Pages'] },
        {
          tag: 'p',
          children: [
            'See ',
            { tag: 'a', page: 'use/tasks', children: ['tasks'] },
            '.',
          ],
        },
        { tag: 'h2', id: 'trash', children: ['Trash'] },
        { tag: 'p', children: ['Trashed pages stay 30 days.'] },
      ],
    },
    {
      path: 'use/tasks',
      title: 'Tasks and boards',
      group: 'Use Ariadne',
      label: 'Tasks and boards',
      blocks: [{ tag: 'h1', id: 'tasks', children: ['Tasks and boards'] }],
    },
  ],
};

// One section for the file: it listens on the document, as in the window.
const root = document.createElement('div');
const open = vi.fn();
const openTasks = vi.fn();
const commands = createCommandRegistry(() => {});
commands.add({ id: 'tasks.open', title: 'Open Tasks', run: openTasks });
let answer: (guide: GuideBundle) => void = () => {};

const $ = <T extends Element>(selector: string) =>
  root.querySelector<T>(selector);
const title = () => $('.help-article h1')?.textContent;
const flush = () => new Promise((resolve) => setTimeout(resolve));
function type(text: string, key?: string) {
  const search = $<HTMLInputElement>('.help-search')!;
  search.value = text;
  search.dispatchEvent(new Event('input'));
  if (key) search.dispatchEvent(new KeyboardEvent('keydown', { key }));
}

beforeAll(() => {
  document.body.append(root);
  const context: SettingsContext = {
    api: {
      guide: () => new Promise<GuideBundle>((resolve) => (answer = resolve)),
      openExternal: vi.fn(() => Promise.resolve()),
    } as never,
    commands,
    onError: vi.fn(),
    connected: () => true,
    attention: vi.fn(),
    title: document.createElement('h2'),
    open,
    openView: vi.fn(),
  };
  helpSection.mount(root, context);
});

describe('Settings > Help', () => {
  it('keeps what was typed while the guide loads, then shows its hits', async () => {
    expect($('.help-status')?.textContent).toBe('Loading the guide…');
    type('trash');
    answer(GUIDE);
    await flush();
    expect($('.help-hit-title')?.textContent).toBe('Pages › Trash');
    type('', 'Escape');
    expect($('.help-contents')?.textContent).toContain('Tasks and boards');
  });

  it('opens on F1, but not with a modifier held', () => {
    open.mockClear();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F1', ctrlKey: true }),
    );
    expect(open).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }));
    expect(open).toHaveBeenCalledWith('help');
  });

  it('lists Open Help and a command per guide page in the palette', () => {
    const titles = commands.list().map((command) => command.title);
    expect(titles).toContain('Open Help');
    expect(titles).toContain('Help: Tasks and boards');
    commands.run('help.use/tasks');
    expect(title()).toBe('Tasks and boards');
  });

  it('opens the first hit on Enter, at its heading', () => {
    type('trash', 'Enter');
    expect(title()).toBe('Pages');
    expect(document.activeElement?.id).toBe('help-trash');
  });

  it('follows guide links inside Help, and Back returns', () => {
    openHelp('use/pages');
    $<HTMLAnchorElement>('.help-article a')!.click();
    expect(title()).toBe('Tasks and boards');
    expect($('.help-action button')?.textContent).toBe('Open Tasks');
    $<HTMLButtonElement>('.help-action button')!.click();
    expect(openTasks).toHaveBeenCalledOnce();
    $<HTMLButtonElement>('.help-back')!.click();
    expect(title()).toBe('Pages');
  });
});
