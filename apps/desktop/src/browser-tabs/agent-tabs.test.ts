import { describe, expect, it } from 'vitest';
import {
  answerAgent,
  type AgentWindow,
  type AgentWindows,
  type AgentWindowTabs,
} from './agent-tabs.ts';
import type { BrowserState, BrowserTab } from './browser-state.ts';

const tab = (id: string, change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: `https://${id}.example/`,
  title: id,
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  byAgent: false,
  ...change,
});

/** One window's tabs: a state, and what agents did to them. */
function fakeTabs(state: BrowserState): AgentWindowTabs & { closed: string[] } {
  const closed: string[] = [];
  return {
    closed,
    state: () => state,
    openForAgent: (url) => {
      const opened = tab('tab-9', { url, title: 'Opened', byAgent: true });
      state.tabs.push(opened);
      return Promise.resolve(opened);
    },
    closeForAgent: (id) => {
      if (!state.tabs.find((t) => t.id === id)?.byAgent) {
        throw new Error('Agents may only close tabs they opened.');
      }
      closed.push(id);
    },
    clip: (id, mode) =>
      Promise.resolve({
        url: `https://${id}.example/`,
        title: id,
        markdown: `${mode} of ${id}`,
        truncated: false,
      }),
  };
}

function windows(...list: AgentWindow[]): AgentWindows {
  return { list: () => list, target: () => list[1] ?? list[0] };
}

const first = {
  id: 1,
  tabs: fakeTabs({
    version: 1,
    tabs: [tab('tab-1'), tab('tab-2', { error: 'ERR_FAILED' })],
    activeId: 'tab-1',
  }),
};
const second = {
  id: 2,
  tabs: fakeTabs({
    version: 1,
    tabs: [tab('tab-1', { url: '', title: '', byAgent: true })],
    activeId: 'tab-1',
  }),
};

describe('answerAgent', () => {
  it('lists every window’s tabs by ids unique in the app', async () => {
    const answer = await answerAgent({ kind: 'list' }, windows(first, second));

    expect(answer).toEqual({
      kind: 'tabs',
      tabs: [
        {
          id: '1.tab-1',
          url: 'https://tab-1.example/',
          title: 'tab-1',
          loading: false,
          active: true,
          byAgent: false,
        },
        {
          id: '1.tab-2',
          url: 'https://tab-2.example/',
          title: 'tab-2',
          loading: false,
          active: false,
          byAgent: false,
          error: 'ERR_FAILED',
        },
        {
          id: '2.tab-1',
          url: '',
          title: '',
          loading: false,
          active: true,
          byAgent: true,
        },
      ],
    });
  });

  it('opens a page in the window agents work in', async () => {
    const target = {
      id: 3,
      tabs: fakeTabs({ version: 1, tabs: [], activeId: undefined }),
    };

    const answer = await answerAgent(
      { kind: 'open', url: 'https://docs.example/' },
      { list: () => [target], target: () => target },
    );

    expect(answer).toMatchObject({
      kind: 'tab',
      tab: { id: '3.tab-9', url: 'https://docs.example/', byAgent: true },
    });
  });

  it('says when no window is open to open a tab in', async () => {
    const answer = await answerAgent(
      { kind: 'open', url: 'https://docs.example/' },
      { list: () => [], target: () => undefined },
    );

    expect(answer).toEqual({
      kind: 'error',
      message: 'No Ariadne window is open.',
    });
  });

  it('reads the tab an id names, in the part asked for', async () => {
    const answer = await answerAgent(
      { kind: 'read', id: '1.tab-1', part: 'selection' },
      windows(first, second),
    );

    expect(answer).toEqual({
      kind: 'text',
      url: 'https://tab-1.example/',
      title: 'tab-1',
      markdown: 'selection of tab-1',
      truncated: false,
    });
  });

  it('refuses ids of no open tab, and tabs that show no page', async () => {
    const all = windows(first, second);

    for (const id of ['3.tab-1', '1.tab-7', 'tab-1', '1tab-1']) {
      await expect(
        answerAgent({ kind: 'read', id, part: 'article' }, all),
      ).resolves.toEqual({
        kind: 'error',
        message: 'No tab has that id. It may have been closed.',
      });
    }
    for (const id of ['1.tab-2', '2.tab-1']) {
      await expect(
        answerAgent({ kind: 'read', id, part: 'article' }, all),
      ).resolves.toEqual({ kind: 'error', message: 'That tab shows no page.' });
    }
  });

  it("closes an agent's tab and passes the refusal for the user's own", async () => {
    const all = windows(first, second);

    const own = await answerAgent({ kind: 'close', id: '1.tab-1' }, all);
    const theirs = await answerAgent({ kind: 'close', id: '2.tab-1' }, all);

    expect(own).toEqual({
      kind: 'error',
      message: 'Agents may only close tabs they opened.',
    });
    expect(theirs).toEqual({ kind: 'closed' });
    expect(second.tabs.closed).toEqual(['tab-1']);
  });

  it('turns an answer it may not send into an error', async () => {
    const huge = {
      id: 4,
      tabs: {
        ...fakeTabs({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' }),
        clip: () =>
          Promise.resolve({
            url: 'https://tab-1.example/',
            title: 'x'.repeat(10_000),
            markdown: '',
            truncated: false,
          }),
      },
    };

    const answer = await answerAgent(
      { kind: 'read', id: '4.tab-1', part: 'article' },
      windows(huge),
    );

    expect(answer).toEqual({
      kind: 'error',
      message: 'The tab gave an answer Ariadne cannot send.',
    });
  });
});
