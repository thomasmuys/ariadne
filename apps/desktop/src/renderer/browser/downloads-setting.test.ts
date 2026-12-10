// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DownloadAction,
  DownloadsState,
} from '../../browser-tabs/downloads.ts';
import { mountDownloadsSetting } from './downloads-setting.ts';

const state = (
  version: number,
  folder: string,
  defaultFolder: boolean,
): DownloadsState => ({ version, folder, defaultFolder, downloads: [] });

afterEach(() => {
  document.body.replaceChildren();
});

function setUp() {
  const root = document.createElement('div');
  document.body.append(root);
  let push: (next: DownloadsState) => void = () => undefined;
  const sent: DownloadAction[] = [];
  const part = mountDownloadsSetting(root, {
    getDownloads: vi.fn(() =>
      Promise.resolve(state(1, '/home/me/Downloads', true)),
    ),
    onDownloads: (listener) => {
      push = listener;
      return () => undefined;
    },
    downloadAction: (action) => {
      sent.push(action);
      return action.type === 'default-folder'
        ? Promise.reject(new Error('Could not save the setting.'))
        : Promise.resolve();
    },
  });
  const named = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === text)!;
  return {
    root,
    part,
    sent,
    named,
    push: (next: DownloadsState) => push(next),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('downloads setting', () => {
  it('shows the folder and changes it', async () => {
    const t = setUp();
    t.part?.show?.();
    await flush();
    expect(t.root.textContent).toContain('/home/me/Downloads');
    expect(t.named('Use the Downloads folder').hidden).toBe(true);
    t.named('Change folder…').click();
    expect(t.sent).toEqual([{ type: 'choose-folder' }]);
    t.push(state(2, '/mnt/nas', false));
    expect(t.root.textContent).toContain('/mnt/nas');
    expect(t.named('Use the Downloads folder').hidden).toBe(false);
  });

  it('shows why going back failed', async () => {
    const t = setUp();
    t.push(state(2, '/mnt/nas', false));
    t.named('Use the Downloads folder').click();
    await flush();
    const alert = t.root.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.hidden).toBe(false);
    expect(alert.textContent).toBe('Could not save the setting.');
  });
});
