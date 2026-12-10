// @vitest-environment happy-dom
import type { CodeLink, CodeLinkSource } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { codeLinkText, createTaskCodeLinks } from './task-code-links.ts';

const TASK = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const SHA = 'a'.repeat(40);

const commit: CodeLink = {
  kind: 'commit',
  sha: SHA,
  title: 'Add the map for T-1',
  author: 'Thomas',
  at: '2026-12-01T10:00:00.000Z',
  url: `https://github.com/owner/game/commit/${SHA}`,
  repository: 'game',
};
const pullRequest: CodeLink = {
  kind: 'pullRequest',
  number: 7,
  title: 'T-1: the map',
  url: 'https://github.com/owner/game/pull/7',
  state: 'merged',
};

/** A host whose answers the test hands out one by one. */
function setup() {
  const waiting: {
    id: string;
    source: CodeLinkSource;
    answer(links: CodeLink[]): void;
  }[] = [];
  const opened: string[] = [];
  const api = {
    call: vi.fn(
      (
        _method: string,
        { id, source }: { id: string; source: CodeLinkSource },
      ) =>
        new Promise<CodeLink[]>((answer) =>
          waiting.push({ id, source, answer }),
        ),
    ),
    openExternal: vi.fn((url: string) => {
      opened.push(url);
      return Promise.resolve();
    }),
  };
  const links = createTaskCodeLinks({ api: api as never, onError: () => {} });
  document.body.replaceChildren(links.element);
  const answer = (source: CodeLinkSource, list: CodeLink[]) => {
    const index = waiting.findIndex((w) => w.source === source);
    const [call] = waiting.splice(index, 1);
    call!.answer(list);
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const texts = () =>
    [...links.element.querySelectorAll('li')].map((li) => li.textContent);
  return { links, api, opened, answer, flush, texts };
}

describe('codeLinkText', () => {
  it('names a pull request by number and state, a commit by short hash', () => {
    expect(codeLinkText(pullRequest)).toBe('#7 T-1: the map (Merged)');
    expect(
      codeLinkText(commit, new Date('2026-12-09T10:00:00Z')).startsWith(
        'aaaaaaa Add the map for T-1 (Thomas, ',
      ),
    ).toBe(true);
  });
});

describe('createTaskCodeLinks', () => {
  it('stays hidden until a link arrives, and fills each kind as it lands', async () => {
    const t = setup();
    void t.links.show(TASK);
    expect(t.links.element.hidden).toBe(true);
    t.answer('commits', [commit]);
    await t.flush();
    expect(t.links.element.hidden).toBe(false);
    expect(t.texts()).toHaveLength(1);
    const commitButton = t.links.element.querySelector('button');
    t.answer('pullRequests', [pullRequest]);
    await t.flush();
    expect(t.texts()[0]).toBe('#7 T-1: the map (Merged)');
    // The commit list was not redrawn under the pointer.
    expect(t.links.element.querySelectorAll('button')[1]).toBe(commitButton);
    commitButton!.click();
    expect(t.opened).toEqual([commit.url]);
  });

  it('shows a commit without a web page as plain text', async () => {
    const t = setup();
    void t.links.show(TASK);
    t.answer('commits', [{ ...commit, url: null }]);
    t.answer('pullRequests', []);
    await t.flush();
    expect(t.links.element.querySelector('button')).toBeNull();
    expect(t.texts()).toHaveLength(1);
  });

  it('drops answers for a task that is no longer open', async () => {
    const t = setup();
    void t.links.show(TASK);
    void t.links.show(OTHER);
    t.answer('commits', [commit]);
    await t.flush();
    expect(t.links.element.hidden).toBe(true);
    void t.links.show(undefined);
    t.answer('commits', [commit]);
    t.answer('pullRequests', [pullRequest]);
    t.answer('pullRequests', [pullRequest]);
    await t.flush();
    expect(t.links.element.hidden).toBe(true);
    expect(t.api.call).toHaveBeenCalledWith('tasks.codeLinks', {
      id: OTHER,
      source: 'pullRequests',
    });
  });
});
