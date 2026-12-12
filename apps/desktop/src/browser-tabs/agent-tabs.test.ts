import type { HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import {
  answerAgent,
  serveAgents,
  type AgentHost,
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
  certificate: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission: undefined,
  signIn: undefined,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
  ...change,
});

/** One window's tabs: a state, and what agents did to them. */
function fakeTabs(state: BrowserState): AgentWindowTabs & { closed: string[] } {
  const closed: string[] = [];
  return {
    closed,
    state: () => state,
    act: (action) => {
      if (action.type !== 'mute' && action.type !== 'unmute') return;
      const at = state.tabs.findIndex((t) => t.id === action.id);
      const muted = action.type === 'mute';
      state.tabs[at] = { ...state.tabs[at]!, muted };
    },
    openForAgent: (url, _wait, profile) => {
      const opened = tab('tab-9', {
        url,
        title: 'Opened',
        byAgent: true,
        ...(profile ? { profile } : {}),
      });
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
  it('says which tabs play sound or are muted, and mutes any tab', async () => {
    const noisy = {
      id: 3,
      tabs: fakeTabs({
        version: 1,
        tabs: [
          tab('tab-1', { audible: true }),
          tab('tab-2', { muted: true, siteMuted: true }),
        ],
        activeId: 'tab-1',
      }),
    };
    const listed = await answerAgent({ kind: 'list' }, windows(noisy));
    expect(listed).toMatchObject({
      tabs: [{ audible: true }, { muted: true, siteMuted: true }],
    });
    expect(listed.kind === 'tabs' && listed.tabs[0]).not.toHaveProperty(
      'siteMuted',
    );
    expect(listed.kind === 'tabs' && listed.tabs[0]).not.toHaveProperty(
      'muted',
    );

    const muted = await answerAgent(
      { kind: 'mute', id: '3.tab-1', muted: true },
      windows(noisy),
    );
    expect(muted).toMatchObject({
      kind: 'tab',
      tab: { id: '3.tab-1', audible: true, muted: true },
    });
    const unmuted = await answerAgent(
      { kind: 'mute', id: '3.tab-2', muted: false },
      windows(noisy),
    );
    expect(unmuted).toMatchObject({ kind: 'tab', tab: { id: '3.tab-2' } });
    expect(unmuted.kind === 'tab' && unmuted.tab).not.toHaveProperty('muted');
    expect(
      await answerAgent(
        { kind: 'mute', id: '3.tab-7', muted: true },
        windows(noisy),
      ),
    ).toMatchObject({ kind: 'error' });
  });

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

  it('opens it in the profile the run’s identity names', async () => {
    const target = {
      id: 3,
      tabs: fakeTabs({ version: 1, tabs: [], activeId: undefined }),
    };
    await answerAgent(
      { kind: 'open', url: 'https://docs.example/', profile: 'p-work' },
      { list: () => [target], target: () => target },
    );
    expect(target.tabs.state().tabs[0]?.profile).toBe('p-work');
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

    for (const id of ['3.tab-1', '1.tab-7', 'tab-1', '1tab-1', '12']) {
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

describe('serveAgents', () => {
  function fakeHost() {
    let onState: (state: HostConnectionState) => void = () => undefined;
    let onEvent: (event: HostEvent) => void = () => undefined;
    const call = vi.fn<AgentHost['call']>(() => Promise.resolve({} as never));
    const host = {
      call,
      onState: (listener) => {
        onState = listener;
        return () => undefined;
      },
      onEvent: (listener) => {
        onEvent = listener;
        return () => undefined;
      },
    } as AgentHost;
    return {
      host,
      call,
      state: (state: HostConnectionState) => onState(state),
      event: (event: HostEvent) => onEvent(event),
    };
  }

  it('asks to serve the browser on every connect', () => {
    const fake = fakeHost();
    serveAgents(fake.host, windows(first));

    fake.state({ status: 'connecting' });
    fake.state({ status: 'connected', health: {} as never });
    fake.state({ status: 'reconnecting', attempt: 1, retryInMs: 250 });
    fake.state({ status: 'connected', health: {} as never });

    expect(fake.call.mock.calls).toEqual([
      ['browser.serve'],
      ['browser.serve'],
    ]);
  });

  it("answers each request under the host's id and ignores other events", async () => {
    const fake = fakeHost();
    serveAgents(fake.host, windows(first));

    fake.event({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    fake.event({
      type: 'event',
      event: 'browser.request',
      data: { requestId: 'browser-7', request: { kind: 'close', id: '9.x' } },
    });
    await vi.waitFor(() => expect(fake.call).toHaveBeenCalled());

    expect(fake.call.mock.calls).toEqual([
      [
        'browser.answer',
        {
          requestId: 'browser-7',
          answer: {
            kind: 'error',
            message: 'No tab has that id. It may have been closed.',
          },
        },
      ],
    ]);
  });
});
