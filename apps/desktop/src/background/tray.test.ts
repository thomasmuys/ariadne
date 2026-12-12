import { describe, expect, it, vi } from 'vitest';
import type { TrayStatus } from './tray-status.ts';

vi.mock('electron', () => ({ Menu: {}, nativeTheme: {}, Tray: class {} }));
const { trayMenu } = await import('./tray.ts');

const quiet: TrayStatus = {
  icon: 'normal',
  tooltip: 'Ariadne',
  needs: [],
  activity: null,
  update: null,
  paused: null,
};
const actions = {
  open: vi.fn(),
  openRun: vi.fn(),
  quickCapture: vi.fn(),
  update: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  settings: vi.fn(),
  quit: vi.fn(),
  captureKey: () => 'Alt+Shift+Space',
};
const labels = (status: TrayStatus) =>
  trayMenu(status, actions).map((item) =>
    item.type === 'separator'
      ? '—'
      : `${item.label}${item.enabled === false ? ' (off)' : ''}`,
  );

describe('trayMenu', () => {
  it('starts with the actions alone when nothing needs the user', () => {
    expect(labels(quiet)).toEqual([
      'Open Ariadne',
      'Quick capture',
      '—',
      'Pause notifications',
      'Settings',
      '—',
      'Quit Ariadne',
    ]);
  });

  it('puts runs, activity and the update first, and opens what is clicked', () => {
    const items = trayMenu(
      {
        ...quiet,
        needs: [{ label: 'Fix & ship needs you', runId: 'r1' }],
        activity: '2 agent runs working',
        update: { label: 'Restart to update to build 9', enabled: true },
      },
      actions,
    );
    expect(items.slice(0, 4).map((item) => item.label ?? '—')).toEqual([
      'Fix && ship needs you',
      '2 agent runs working',
      'Restart to update to build 9',
      '—',
    ]);
    items[0]?.click?.({} as never, undefined, {});
    expect(actions.openRun).toHaveBeenCalledWith('r1');
    items[2]?.click?.({} as never, undefined, {});
    expect(actions.update).toHaveBeenCalled();
  });

  it('offers Resume and says until when while paused', () => {
    expect(
      labels({ ...quiet, paused: 'Notifications paused until 15:00' }).slice(
        3,
        5,
      ),
    ).toEqual([
      'Notifications paused until 15:00 (off)',
      'Resume notifications',
    ]);
  });
});
