import { describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from './browser-state.ts';
import { TabPage, type TabPageEvents } from './tab-page.ts';
import { asView, FakeView } from './test-fixtures/fake-page.ts';

/** A page with every event it sends written down, in order. */
function setUp(byAgent = false) {
  const view = new FakeView('personal');
  const contents = view.webContents;
  const said: (string | Partial<BrowserTab>)[] = [];
  const key = vi.fn();
  const events: TabPageEvents = {
    update: (change) => said.push(change),
    settled: () => said.push('settled'),
    newDocument: () => said.push('new document'),
    seen: (navigated) => said.push(navigated ? 'seen page' : 'seen title'),
    zoom: (direction) => said.push(`zoom ${direction}`),
    openWindow: (url, background) =>
      said.push(`open ${url}${background ? ' behind' : ''}`),
    key,
    contextMenu: (params) => said.push(`menu at ${params.x},${params.y}`),
  };
  const page = new TabPage(asView(view), events, byAgent);
  return { page, view, contents, key, said };
}

const found = (
  contents: FakeView['webContents'],
  requestId: number,
  matches = 3,
) =>
  contents.emit(
    'found-in-page',
    {},
    { requestId, activeMatchOrdinal: 1, matches, finalUpdate: true },
  );

describe('TabPage', () => {
  it('follows loads: start, address and history, end', () => {
    const { page, contents, said } = setUp();
    page.load('https://example.com/');
    expect(contents.loads).toEqual(['https://example.com/']);
    contents.emit('did-start-loading');
    contents.url = 'https://example.com/';
    contents.history.back = true;
    contents.emit('did-stop-loading');
    expect(said).toEqual([
      { loading: true, error: undefined },
      {
        loading: false,
        url: 'https://example.com/',
        canGoBack: true,
        canGoForward: false,
      },
      'settled',
    ]);
  });

  it('keeps the typed address when a first load fails', () => {
    const { contents, said } = setUp();
    contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', '', true);
    contents.emit('did-stop-loading');
    expect(said).toEqual([
      { loading: false, error: 'ERR_NAME_NOT_RESOLVED' },
      'settled',
      { loading: false, canGoBack: false, canGoForward: false },
      'settled',
    ]);
  });

  it('ignores a load cut short by another, and failures in frames', () => {
    const { contents, said } = setUp();
    contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true);
    contents.emit(
      'did-fail-load',
      {},
      -105,
      'ERR_NAME_NOT_RESOLVED',
      '',
      false,
    );
    expect(said).toEqual([]);
  });

  it('names a certificate error, and forgets it on the next load', () => {
    const { contents, said } = setUp();
    contents.emit(
      'did-fail-load',
      {},
      -202,
      'ERR_CERT_AUTHORITY_INVALID',
      'https://self-signed.example/',
      true,
    );
    contents.emit('did-start-loading');
    expect(said).toEqual([
      {
        loading: false,
        error: 'ERR_CERT_AUTHORITY_INVALID',
        certificate: { host: 'self-signed.example', problem: 'unknown-issuer' },
      },
      'settled',
      { loading: true, error: undefined, certificate: undefined },
    ]);
  });

  it('shows a page whose process stopped as an error, and silent', () => {
    const { contents, said } = setUp();
    contents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(said).toEqual([
      { loading: false, audible: false, error: 'The page stopped (crashed)' },
      'settled',
    ]);
  });

  it('tells new pages, then their titles, cut to 500 characters', () => {
    const { contents, said } = setUp();
    contents.url = 'https://example.com/';
    contents.emit('did-navigate');
    contents.emit('page-title-updated', {}, 'x'.repeat(2000));
    contents.url = 'https://example.com/#part';
    contents.emit('did-navigate-in-page', {}, contents.url, true);
    contents.emit('did-navigate-in-page', {}, 'https://ads.example/', false);
    // Reload or Back reuses an entry that has its title, and gets no new one.
    contents.entryTitle = 'Again';
    contents.emit('did-navigate');
    const history = { canGoBack: false, canGoForward: false };
    expect(said).toEqual([
      {
        url: 'https://example.com/',
        ...history,
        found: undefined,
        // The page before's title is not the new page's.
        title: '',
      },
      'new document',
      'seen page',
      { title: 'x'.repeat(500) },
      'seen title',
      { url: 'https://example.com/#part', ...history },
      'seen page',
      {
        url: 'https://example.com/#part',
        ...history,
        found: undefined,
        title: 'Again',
      },
      'new document',
      'seen page',
    ]);
  });

  it('only goes to web addresses', () => {
    const { contents } = setUp();
    const go = (event: string, url: string) => {
      let prevented = false;
      contents.emit(event, { url, preventDefault: () => (prevented = true) });
      return prevented;
    };
    expect(go('will-navigate', 'file:///etc/passwd')).toBe(true);
    expect(go('will-redirect', 'ariadne-file://x')).toBe(true);
    expect(go('will-navigate', 'https://example.org/')).toBe(false);
    expect(go('will-redirect', 'https://example.org/')).toBe(false);
  });

  it('asks for new windows as tabs and never opens one itself', () => {
    const { contents, said } = setUp();
    const open = (url: string, disposition: string) =>
      contents.openHandler!({ url, disposition });
    expect(open('https://a.com/', 'foreground-tab')).toEqual({
      action: 'deny',
    });
    expect(open('https://b.com/', 'background-tab')).toEqual({
      action: 'deny',
    });
    expect(open('file:///etc/passwd', 'foreground-tab')).toEqual({
      action: 'deny',
    });
    expect(said).toEqual(['open https://a.com/', 'open https://b.com/ behind']);
  });

  it('passes on keys and Ctrl with the mouse wheel', () => {
    const { contents, key, said } = setUp();
    const input = { type: 'keyDown', key: 'f' };
    contents.emit('before-input-event', {}, input);
    contents.emit('zoom-changed', {}, 'in');
    expect(key).toHaveBeenCalledWith({}, input);
    expect(said).toEqual(['zoom in']);
  });

  it('passes on right-clicks and runs menu actions on the page', () => {
    const { page, contents, said } = setUp();
    contents.emit('context-menu', {}, { x: 5, y: 6 });
    expect(said).toEqual(['menu at 5,6']);
    page.run({ type: 'copy-image', x: 5, y: 6 });
    page.run({ type: 'save-image', url: 'https://a.example/cat.png' });
    page.run({ type: 'edit', command: 'selectAll' });
    page.run({ type: 'replace-misspelling', word: 'the' });
    page.run({ type: 'add-to-dictionary', word: 'teh' });
    page.close();
    page.run({ type: 'edit', command: 'cut' });
    expect(contents.menuCalls).toEqual([
      'copy-image:5,6',
      'download:https://a.example/cat.png',
      'selectAll',
      'replace:the',
      'dictionary:teh',
    ]);
  });

  it('steps history only where there is a page that way', () => {
    const { page, contents } = setUp();
    expect(page.canGo('back')).toBe(false);
    page.go('back');
    contents.history.forward = true;
    expect(page.canGo('forward')).toBe(true);
    page.go('forward');
    page.go('reload');
    page.go('stop');
    expect(contents.calls).toEqual(['forward', 'reload', 'stop']);
    page.close();
    expect(page.alive).toBe(false);
    expect(page.canGo('forward')).toBe(false);
    page.go('reload');
    expect(contents.calls).toEqual(['forward', 'reload', 'stop', 'close']);
  });

  it('does nothing to a closed page, and refuses to clip it', async () => {
    const { page, view, contents } = setUp();
    expect(page.shows(asView(view).webContents)).toBe(true);
    const other = asView(new FakeView('personal')).webContents;
    expect(page.shows(other)).toBe(false);
    expect(page.blank).toBe(true);
    contents.url = 'https://example.com/';
    expect(page.blank).toBe(false);
    page.close();
    page.load('https://example.org/');
    page.focus();
    page.find('a', { forward: true, again: false });
    page.setZoom(2);
    expect(contents.loads).toEqual([]);
    expect(contents.finds).toEqual([]);
    expect(contents.zoomFactor).toBe(1);
    expect(contents.calls).toEqual(['close']);
    expect(page.blank).toBe(false);
    await expect(page.clip('article')).rejects.toThrow(
      'This tab shows no page to clip.',
    );
  });

  describe('find', () => {
    it('steps through matches and shows only the latest find', () => {
      const { page, contents, said } = setUp();
      page.find('wo', { forward: true, again: false });
      page.find('word', { forward: true, again: false });
      page.find('word', { forward: false, again: true });
      expect(contents.finds).toEqual([
        { text: 'wo', forward: true, findNext: true },
        { text: 'word', forward: true, findNext: true },
        { text: 'word', forward: false, findNext: false },
      ]);
      // An answer to an older find is dropped.
      found(contents, 1, 9);
      expect(said).toEqual([]);
      found(contents, 3);
      expect(said).toEqual([
        { found: { text: 'word', active: 1, matches: 3 } },
      ]);
    });

    it('ends with a new document or when stopped', () => {
      const { page, contents, said } = setUp();
      page.find('a', { forward: true, again: false });
      contents.emit('did-navigate');
      said.length = 0;
      found(contents, 1);
      page.find('a', { forward: true, again: false });
      page.stopFind();
      found(contents, 2);
      expect(said).toEqual([]);
      expect(contents.calls).toEqual(['stop-find:keepSelection']);
    });
  });

  describe('clip', () => {
    it('reads the page in a world of its own', async () => {
      const { page, contents } = setUp();
      contents.scriptAnswer = Promise.resolve({
        markdown: 'Hello',
        truncated: false,
      });
      await expect(page.clip('selection')).resolves.toEqual({
        markdown: 'Hello',
        truncated: false,
      });
      expect(contents.scripts).toHaveLength(1);
      expect(contents.scripts[0]!.world).not.toBe(0);
      expect(contents.scripts[0]!.world).not.toBe(999);
      expect(contents.scripts[0]!.code).toContain('"selection"');
    });

    it('cuts an answer longer than a clip may be', async () => {
      const { page, contents } = setUp();
      contents.scriptAnswer = Promise.resolve({
        markdown: 'x'.repeat(300_000),
        truncated: false,
      });
      const clip = await page.clip('article');
      expect(clip.markdown).toHaveLength(200_000);
      expect(clip.truncated).toBe(true);
    });

    it('refuses a page that gives no clip', async () => {
      const { page, contents } = setUp();
      contents.scriptAnswer = Promise.resolve({ markdown: 3 });
      await expect(page.clip('article')).rejects.toThrow(
        'The page did not answer. Try again.',
      );
    });

    it('gives up on a page that never answers', async () => {
      vi.useFakeTimers();
      try {
        const { page, contents } = setUp();
        contents.scriptAnswer = new Promise(() => undefined);
        const failed = expect(page.clip('article')).rejects.toThrow(
          'did not answer',
        );
        await vi.advanceTimersByTimeAsync(10_000);
        await failed;
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('sign-in', () => {
    /** Emits Electron's `login` event; returns what the callback got. */
    function login(
      contents: FakeView['webContents'],
      url: string,
      navigation = true,
    ) {
      const answers: string[][] = [];
      const event = {
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
      };
      contents.emit(
        'login',
        event,
        { url, isRequestForNavigation: navigation, firstAuthAttempt: true },
        { isProxy: false, scheme: 'basic', host: 'h', port: 443, realm: 'r' },
        (...given: string[]) => answers.push(given),
      );
      return { event, answers };
    }
    const signIns = (said: (string | Partial<BrowserTab>)[]) =>
      said.flatMap((s) =>
        typeof s === 'object' && 'signIn' in s ? [s.signIn] : [],
      );

    it('asks on the bar and signs in with what the user typed', () => {
      const { page, contents, said } = setUp();
      const { event, answers } = login(contents, 'https://intranet.example/');
      expect(event.prevented).toBe(true);
      const [prompt] = signIns(said);
      expect(prompt).toMatchObject({ origin: 'https://intranet.example' });
      page.signIn(prompt!.id, { user: 'ann', password: 'secret' });
      expect(answers).toEqual([['ann', 'secret']]);
      expect(signIns(said).at(-1)).toBeUndefined();
    });

    it('cancels on Cancel, Stop, a new page or closing the tab', () => {
      const { page, contents, said } = setUp();
      const first = login(contents, 'https://a.example/');
      page.signIn(signIns(said)[0]!.id);
      expect(first.answers).toEqual([[]]);
      const second = login(contents, 'https://a.example/');
      page.go('stop');
      expect(second.answers).toEqual([[]]);
      const third = login(contents, 'https://a.example/');
      // A frame's navigation, or one in the page, leaves it waiting.
      contents.emit('did-start-navigation', {
        isMainFrame: false,
        isSameDocument: false,
      });
      contents.emit('did-start-navigation', {
        isMainFrame: true,
        isSameDocument: true,
      });
      expect(third.answers).toEqual([]);
      contents.emit('did-start-navigation', {
        isMainFrame: true,
        isSameDocument: false,
      });
      expect(third.answers).toEqual([[]]);
      const crashed = login(contents, 'https://a.example/');
      contents.emit('render-process-gone', {}, { reason: 'crashed' });
      expect(crashed.answers).toEqual([[]]);
      const fourth = login(contents, 'https://a.example/');
      page.close();
      expect(fourth.answers).toEqual([[]]);
    });

    it("refuses at once in agents' tabs and for other sites' images", () => {
      const agent = setUp(true);
      expect(login(agent.contents, 'https://a.example/').answers).toEqual([[]]);
      expect(signIns(agent.said)).toEqual([]);
      const mine = setUp();
      mine.contents.url = 'https://news.example/';
      expect(
        login(mine.contents, 'https://ads.example/pixel', false).answers,
      ).toEqual([[]]);
      expect(signIns(mine.said)).toEqual([]);
    });
  });
});
