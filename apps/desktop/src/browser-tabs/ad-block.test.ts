import { describe, expect, it, vi } from 'vitest';
import {
  adBlockSite,
  AdBlockStore,
  MAX_ALLOWED_SITES,
  parseAdBlockAction,
} from './ad-block.ts';

describe('adBlockSite', () => {
  it('is the host of a web page', () => {
    expect(adBlockSite('https://news.example.com/a?b')).toBe(
      'news.example.com',
    );
    expect(adBlockSite('http://Example.com./')).toBe('example.com');
  });

  it('is nothing for other pages', () => {
    expect(adBlockSite('chrome-extension://abc/popup.html')).toBeUndefined();
    expect(adBlockSite('about:blank')).toBeUndefined();
    expect(adBlockSite('not a url')).toBeUndefined();
  });
});

describe('parseAdBlockAction', () => {
  it('reads a switch for every site or one', () => {
    expect(parseAdBlockAction({ type: 'set-on', on: false })).toEqual({
      type: 'set-on',
      on: false,
    });
    expect(
      parseAdBlockAction({ type: 'site', site: 'example.com', blocked: false }),
    ).toEqual({ type: 'site', site: 'example.com', blocked: false });
  });

  it('refuses anything else', () => {
    expect(parseAdBlockAction(null)).toBeUndefined();
    expect(parseAdBlockAction({ type: 'set-on', on: 'yes' })).toBeUndefined();
    for (const site of ['Example.com', 'a b', 'x/y', 'a@b', '', 7]) {
      expect(
        parseAdBlockAction({ type: 'site', site, blocked: true }),
      ).toBeUndefined();
    }
    expect(
      parseAdBlockAction({
        type: 'site',
        site: 'a'.repeat(300),
        blocked: true,
      }),
    ).toBeUndefined();
  });
});

describe('AdBlockStore', () => {
  const made = (saved?: unknown) => {
    const save = vi.fn();
    return { store: new AdBlockStore({ saved, save }), save };
  };

  it('blocks on every web page by default', () => {
    const { store } = made();
    expect(store.on).toBe(true);
    expect(store.blocksOn('https://example.com/')).toBe(true);
    expect(store.blocksOn('chrome-extension://abc/')).toBe(false);
  });

  it('turns blocking off for one site and back on', () => {
    const { store, save } = made();
    const heard = vi.fn();
    store.onChange(heard);
    store.act({ type: 'site', site: 'example.com', blocked: false });
    expect(store.blocksOn('https://example.com/news')).toBe(false);
    expect(store.blocksOn('https://www.example.com/')).toBe(true);
    expect(save).toHaveBeenLastCalledWith({
      on: true,
      allowed: ['example.com'],
    });
    store.act({ type: 'site', site: 'example.com', blocked: true });
    expect(store.blocksOn('https://example.com/news')).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(store.state().version).toBe(2);
  });

  it('turns blocking off everywhere', () => {
    const { store, save } = made();
    store.act({ type: 'set-on', on: false });
    expect(store.blocksOn('https://example.com/')).toBe(false);
    expect(save).toHaveBeenLastCalledWith({ on: false, allowed: [] });
  });

  it('changes nothing for a switch already in place', () => {
    const { store, save } = made();
    store.act({ type: 'set-on', on: true });
    store.act({ type: 'site', site: 'example.com', blocked: true });
    expect(save).not.toHaveBeenCalled();
    expect(store.state().version).toBe(0);
  });

  it('lists the newest site first and forgets the oldest past the limit', () => {
    const { store } = made();
    for (let i = 0; i <= MAX_ALLOWED_SITES; i++) {
      store.act({ type: 'site', site: `s${i}.example`, blocked: false });
    }
    const { allowed } = store.state();
    expect(allowed).toHaveLength(MAX_ALLOWED_SITES);
    expect(allowed[0]).toBe(`s${MAX_ALLOWED_SITES}.example`);
    expect(allowed).not.toContain('s0.example');
  });

  it('reads its file, skipping what is not a site', () => {
    const { store } = made({
      on: false,
      allowed: ['a.example', 'B.example', 3, 'a.example', 'c.example'],
    });
    expect(store.state()).toMatchObject({
      on: false,
      allowed: ['c.example', 'a.example'],
    });
    expect(made('broken').store.on).toBe(true);
  });

  it('says when the lists were downloaded, and why they were not', () => {
    const { store, save } = made();
    store.listsLoaded({ at: new Date('2026-12-11T08:00:00Z') });
    store.listsLoaded({ error: 'x'.repeat(1000) });
    const state = store.state();
    expect(state.listsUpdatedAt).toBe('2026-12-11T08:00:00.000Z');
    expect(state.listsError).toHaveLength(300);
    expect(save).not.toHaveBeenCalled();
  });
});
