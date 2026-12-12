import { siteOf } from './browser-state.ts';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_ZOOM_SITES,
  parseZoomFile,
  zoomPercent,
  zoomStep,
  ZoomStore,
} from './zoom.ts';

describe('zoomStep', () => {
  it('steps through the levels and stops at either end', () => {
    expect(zoomStep(1, 'in')).toBe(1.1);
    expect(zoomStep(1, 'out')).toBe(0.9);
    expect(zoomStep(1.25, 'reset')).toBe(1);
    expect(zoomStep(5, 'in')).toBe(5);
    expect(zoomStep(0.25, 'out')).toBe(0.25);
    // A factor between levels goes to the next one each way.
    expect(zoomStep(1.2, 'in')).toBe(1.25);
    expect(zoomStep(1.2, 'out')).toBe(1.1);
  });

  it('shows factors as whole percents', () => {
    expect(zoomPercent(1.1)).toBe(110);
    expect(zoomPercent(0.67)).toBe(67);
  });
});

describe('siteOf', () => {
  it('keeps the host name of web pages only', () => {
    expect(siteOf('https://Docs.Example.com:8443/a?b')).toBe(
      'docs.example.com',
    );
    expect(siteOf('http://localhost:3000/')).toBe('localhost');
    expect(siteOf('file:///etc/passwd')).toBeUndefined();
    expect(siteOf('')).toBeUndefined();
  });
});

describe('parseZoomFile', () => {
  it('keeps sensible entries only', () => {
    const parsed = parseZoomFile({
      profiles: {
        default: { 'a.com': 1.25, 'b.com': 1, 'c.com': 99, 'd.com': 'x' },
        empty: {},
        broken: 3,
      },
    });
    expect([...parsed]).toEqual([['default', new Map([['a.com', 1.25]])]]);
    expect(parseZoomFile(undefined).size).toBe(0);
    expect(parseZoomFile({ profiles: [] }).size).toBe(0);
  });
});

describe('ZoomStore', () => {
  it('keeps zoom per site and profile, and saves each change', () => {
    const save = vi.fn();
    const store = new ZoomStore({ saved: undefined, save });
    const changed = vi.fn();
    store.onChange(changed);
    store.set('default', 'a.com', 1.5);
    expect(store.get('default', 'a.com')).toBe(1.5);
    expect(store.get('work', 'a.com')).toBe(1);
    expect(save).toHaveBeenLastCalledWith({
      profiles: { default: { 'a.com': 1.5 } },
    });
    expect(changed).toHaveBeenCalledWith('default', 'a.com');
    // The same level again changes nothing.
    store.set('default', 'a.com', 1.5);
    expect(save).toHaveBeenCalledTimes(1);
    // Back at 100% the site is not kept.
    store.set('default', 'a.com', 1);
    expect(save).toHaveBeenLastCalledWith({ profiles: {} });
  });

  it('reads what was saved and forgets a deleted profile', () => {
    const save = vi.fn();
    const store = new ZoomStore({
      saved: { profiles: { work: { 'a.com': 0.8 } } },
      save,
    });
    expect(store.get('work', 'a.com')).toBe(0.8);
    store.forget('work');
    expect(store.get('work', 'a.com')).toBe(1);
    expect(save).toHaveBeenLastCalledWith({ profiles: {} });
    store.forget('work');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('zooms the pages before saving, which may fail', () => {
    const store = new ZoomStore({
      saved: undefined,
      save: () => {
        throw new Error('disk full');
      },
    });
    const changed = vi.fn();
    store.onChange(changed);
    expect(() => store.set('default', 'a.com', 1.1)).toThrow('disk full');
    expect(changed).toHaveBeenCalledWith('default', 'a.com');
  });

  it('forgets the longest unchanged site past the limit', () => {
    const store = new ZoomStore({ saved: undefined, save: vi.fn() });
    for (let i = 0; i <= MAX_ZOOM_SITES; i++) {
      store.set('default', `s${i}.com`, 1.1);
    }
    expect(store.get('default', 's0.com')).toBe(1);
    expect(store.get('default', 's1.com')).toBe(1.1);
    expect(store.get('default', `s${MAX_ZOOM_SITES}.com`)).toBe(1.1);
  });
});
