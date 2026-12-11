// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdBlockAction,
  AdBlockState,
} from '../../browser-tabs/ad-block.ts';
import { createAdBlockSwitch } from './ad-block-switch.ts';

const STATE: AdBlockState = {
  version: 1,
  on: true,
  allowed: ['ads-ok.example'],
  listsUpdatedAt: null,
  listsError: null,
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => document.body.replaceChildren());

function setUp(answer: () => Promise<void> = () => Promise.resolve()) {
  let push: (state: AdBlockState) => void = () => undefined;
  const sent: AdBlockAction[] = [];
  const reload = vi.fn();
  const onError = vi.fn();
  const part = createAdBlockSwitch({
    api: {
      getAdBlock: () => Promise.resolve(STATE),
      onAdBlock: (listener) => {
        push = listener;
        return () => undefined;
      },
      adBlockAction: (action) => {
        sent.push(action);
        return answer();
      },
    },
    reload,
    onError,
  });
  document.body.append(part.root);
  const box = part.root.querySelector('input')!;
  const note = part.root.querySelector('p')!;
  return {
    part,
    box,
    note,
    sent,
    reload,
    onError,
    push: (s: AdBlockState) => push(s),
  };
}

describe('createAdBlockSwitch', () => {
  it('shows whether the site’s ads are blocked', async () => {
    const { part, box, note } = setUp();
    part.render('https://news.example/a');
    expect(part.root.hidden).toBe(true);
    part.load();
    await flush();
    expect(part.root.hidden).toBe(false);
    expect(box.checked).toBe(true);
    expect(note.textContent).toBe(
      'Ads and trackers are blocked on news.example.',
    );
    part.render('https://ads-ok.example/');
    expect(box.checked).toBe(false);
    expect(note.textContent).toBe('Ads and trackers load on ads-ok.example.');
  });

  it('turns blocking off for the site, then reloads the tab', async () => {
    const { part, box, sent, reload } = setUp();
    part.load();
    part.render('https://news.example/a');
    await flush();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(sent).toEqual([
      { type: 'site', site: 'news.example', blocked: false },
    ]);
    expect(reload).not.toHaveBeenCalled();
    await flush();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('keeps the choice shown until main answers, and undoes a refused one', async () => {
    let refuse: (error: Error) => void = () => undefined;
    const { part, box, push, reload, onError } = setUp(
      () => new Promise((_resolve, reject) => (refuse = reject)),
    );
    part.load();
    part.render('https://news.example/a');
    await flush();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    // An older state arriving meanwhile doesn't flip the switch back.
    push({ ...STATE, version: 2 });
    expect(box.checked).toBe(false);
    refuse(new Error('No'));
    await flush();
    expect(box.checked).toBe(true);
    expect(onError).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('is off and says so when Settings turned blocking off', async () => {
    const { part, box, note, push } = setUp();
    part.render('https://news.example/');
    push({ ...STATE, version: 3, on: false });
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
    expect(note.textContent).toBe('Off for every site in Settings › Browser.');
  });

  it('hides on a page that is not a web site', async () => {
    const { part } = setUp();
    part.load();
    await flush();
    part.render('chrome-extension://abc/popup.html');
    expect(part.root.hidden).toBe(true);
  });
});
