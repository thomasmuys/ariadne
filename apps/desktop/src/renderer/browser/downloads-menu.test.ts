// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Download,
  DownloadAction,
  DownloadsState,
} from '../../browser-tabs/downloads.ts';
import {
  createDownloadsMenu,
  downloadLine,
  toggleText,
} from './downloads-menu.ts';

const MB = 1024 * 1024;

const download = (change: Partial<Download> = {}): Download => ({
  id: 'd-1',
  name: 'report.pdf',
  status: 'progressing',
  received: 2 * MB,
  total: 8 * MB,
  canOpen: true,
  ...change,
});

const state = (version: number, downloads: Download[]): DownloadsState => ({
  version,
  folder: '/home/me/Downloads',
  defaultFolder: true,
  downloads,
});

function setUp(initial: DownloadsState = state(0, [])) {
  const toggle = document.createElement('button');
  const panel = document.createElement('div');
  panel.id = 'downloads';
  document.body.append(toggle, panel);
  let push: (next: DownloadsState) => void = () => undefined;
  const sent: DownloadAction[] = [];
  let refuse: string | undefined;
  const options = {
    toggle,
    panel,
    api: {
      getDownloads: vi.fn(() => Promise.resolve(initial)),
      onDownloads: (listener: (next: DownloadsState) => void) => {
        push = listener;
        return () => undefined;
      },
      downloadAction: (action: DownloadAction) => {
        sent.push(action);
        return refuse ? Promise.reject(new Error(refuse)) : Promise.resolve();
      },
    },
    openSettings: vi.fn(),
    onFinished: vi.fn(),
    onError: vi.fn(),
  };
  const menu = createDownloadsMenu(options);
  const named = (name: string) =>
    [...panel.querySelectorAll('button')].find(
      (b) => !b.hidden && b.getAttribute('aria-label') === name,
    );
  return {
    toggle,
    panel,
    menu,
    options,
    sent,
    named,
    push: (next: DownloadsState) => push(next),
    refuse: (message: string) => (refuse = message),
    rows: () => [...panel.querySelectorAll('li')],
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  document.body.replaceChildren();
});

describe('downloadLine', () => {
  it('says how far a download is, or how it ended', () => {
    expect(downloadLine(download())).toBe('2.0 MB of 8.0 MB');
    expect(downloadLine(download({ total: 0 }))).toBe('2.0 MB');
    expect(downloadLine(download({ status: 'paused' }))).toBe(
      'Paused, 2.0 MB of 8.0 MB',
    );
    expect(downloadLine(download({ status: 'done', total: 8 * MB }))).toBe(
      'Done, 8.0 MB',
    );
    expect(
      downloadLine(download({ status: 'done', canOpen: false, total: MB })),
    ).toBe('Done, 1.0 MB. Programs open from their folder.');
    expect(downloadLine(download({ status: 'cancelled' }))).toBe('Cancelled');
    expect(
      downloadLine(download({ status: 'failed', error: 'Could not save' })),
    ).toBe('Could not save');
  });
});

describe('toggleText', () => {
  it('shows progress while files come in', () => {
    expect(toggleText(state(1, []))).toBe('Downloads');
    expect(toggleText(state(1, [download()]))).toBe('Downloading 25%');
    expect(toggleText(state(1, [download({ total: 0 })]))).toBe('Downloading…');
    expect(toggleText(state(1, [download({ status: 'done' })]))).toBe(
      'Downloads',
    );
  });
});

describe('downloads menu', () => {
  it('hides the button until there is a download', async () => {
    const t = setUp();
    t.menu.load();
    await flush();
    expect(t.toggle.hidden).toBe(true);
    t.push(state(1, [download()]));
    expect(t.toggle.hidden).toBe(false);
    expect(t.toggle.textContent).toBe('Downloading 25%');
    t.toggle.click();
    expect(t.panel.hidden).toBe(false);
    expect(t.panel.textContent).toContain('Saved to /home/me/Downloads');
  });

  it('offers what fits each download', () => {
    const t = setUp();
    t.push(
      state(1, [
        download({ id: 'd-1', name: 'a.pdf' }),
        download({ id: 'd-2', name: 'b.pdf', status: 'paused' }),
        download({ id: 'd-3', name: 'c.pdf', status: 'done' }),
        download({ id: 'd-4', name: 'd.exe', status: 'done', canOpen: false }),
        download({ id: 'd-5', name: 'e.zip', status: 'failed', error: 'x' }),
      ]),
    );
    const visible = (row: HTMLLIElement) =>
      [...row.querySelectorAll('button')]
        .filter((b) => !b.hidden)
        .map((b) => b.textContent);
    expect(t.rows().map(visible)).toEqual([
      ['Cancel'],
      ['Resume', 'Cancel'],
      ['Open', 'Show in folder', 'Remove'],
      ['Show in folder', 'Remove'],
      ['Remove'],
    ]);
    expect(t.rows()[0]!.querySelector('progress')!.hidden).toBe(false);
    expect(t.rows()[2]!.querySelector('progress')!.hidden).toBe(true);
  });

  it('sends what a button asks, and shows why it was refused', async () => {
    const t = setUp();
    t.push(state(1, [download({ status: 'done' })]));
    t.named('Open, report.pdf')!.click();
    expect(t.sent).toEqual([{ type: 'open', id: 'd-1' }]);
    t.refuse('report.pdf is no longer in its folder.');
    t.named('Show in folder, report.pdf')!.click();
    await flush();
    const alert = t.panel.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.hidden).toBe(false);
    expect(alert.textContent).toContain('no longer in its folder');
  });

  it('keeps each row in place as progress comes in', () => {
    const t = setUp();
    t.push(state(1, [download()]));
    const row = t.rows()[0];
    const cancel = t.named('Cancel, report.pdf');
    t.push(state(2, [download({ received: 6 * MB })]));
    expect(t.rows()[0]).toBe(row);
    expect(t.named('Cancel, report.pdf')).toBe(cancel);
    expect(row!.textContent).toContain('6.0 MB of 8.0 MB');
    expect(t.toggle.textContent).toBe('Downloading 75%');
  });

  it('puts a new download on top without moving the others', async () => {
    const t = setUp();
    t.push(state(1, [download({ id: 'd-1', name: 'a.pdf', status: 'done' })]));
    const row = t.rows()[0]!;
    const moves = vi.fn();
    new MutationObserver((records) => {
      if (records.some((r) => [...r.removedNodes].includes(row))) moves();
    }).observe(t.panel, { childList: true, subtree: true });
    t.push(
      state(2, [
        download({ id: 'd-2', name: 'b.pdf' }),
        download({ id: 'd-1', name: 'a.pdf', status: 'done' }),
      ]),
    );
    expect(t.rows().map((r) => r.querySelector('span')!.textContent)).toEqual([
      'b.pdf',
      'a.pdf',
    ]);
    expect(t.rows()[1]).toBe(row);
    await Promise.resolve();
    expect(moves).not.toHaveBeenCalled();
  });

  it('hides a reason once its row goes or the list opens again', async () => {
    const t = setUp();
    t.push(state(1, [download({ status: 'done' })]));
    t.toggle.click();
    t.refuse('That download is no longer in the list.');
    t.named('Open, report.pdf')!.click();
    await flush();
    const alert = t.panel.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.hidden).toBe(false);
    t.push(state(2, [download({ id: 'd-2', status: 'done' })]));
    expect(alert.hidden).toBe(true);
    t.named('Open, report.pdf')!.click();
    await flush();
    expect(alert.hidden).toBe(false);
    t.toggle.click();
    t.toggle.click();
    expect(alert.hidden).toBe(true);
  });

  it('drops an older list that lands after a newer one', () => {
    const t = setUp();
    t.push(state(3, [download({ status: 'done' })]));
    t.push(state(2, [download()]));
    expect(t.toggle.textContent).toBe('Downloads');
  });

  it('says once when a download finishes', () => {
    const t = setUp();
    t.push(state(1, [download()]));
    t.push(state(2, [download({ status: 'done' })]));
    t.push(state(3, [download({ status: 'done' })]));
    expect(t.options.onFinished).toHaveBeenCalledTimes(1);
    expect(t.options.onFinished).toHaveBeenCalledWith('Downloaded report.pdf');
  });

  it('clears finished downloads and links to Settings', () => {
    const t = setUp();
    t.push(state(1, [download({ status: 'done' })]));
    t.toggle.click();
    const clear = [...t.panel.querySelectorAll('button')].find(
      (b) => b.textContent === 'Clear list',
    )!;
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(t.sent).toEqual([{ type: 'clear' }]);
    t.push(state(2, []));
    expect(t.toggle.hidden).toBe(true);
    expect(t.panel.hidden).toBe(true);
    t.push(state(3, [download({ id: 'd-2', status: 'done' })]));
    t.toggle.click();
    t.named('Change downloads folder in Settings')!.click();
    expect(t.options.openSettings).toHaveBeenCalled();
    expect(t.panel.hidden).toBe(true);
  });
});
