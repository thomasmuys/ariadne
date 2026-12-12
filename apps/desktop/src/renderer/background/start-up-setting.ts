import type {
  BackgroundApi,
  BackgroundState,
  StartUpState,
} from '../../background/channels.ts';
import type { CommandRegistry } from '../commands/registry.ts';
import { button, el } from '../dom.ts';

export const START_UP_LABEL = 'Start Ariadne when I sign in to Windows';
export const START_IN_TRAY_LABEL = 'Start in the tray, without a window';

/** The line under Start in the tray, as the setting stands. */
export function startUpHelp(startUp: StartUpState): string {
  if (startUp.turnedOffInWindows)
    return 'Windows has turned Ariadne off in Settings › Apps › Startup, so it won’t start when you sign in. Turn it back on there.';
  if (!startUp.on)
    return 'Off: Ariadne starts when you open it from the Start menu or the taskbar.';
  return startUp.inTray
    ? 'Ariadne starts with your computer and waits in the notification area. Click its icon or press the quick capture shortcut when you need it.'
    : 'Ariadne starts with your computer and opens its window.';
}

/**
 * Settings › Background › Start with Windows (#1042): the login item, Start
 * in the tray, and, when Windows' Startup apps turned Ariadne off, a note
 * with a button to go there. Main does the rest (`background/start-up.ts`).
 * `draw` takes the section's state; the part hides where Ariadne can't
 * start at sign-in.
 */
export function startUpSetting(
  api: Pick<
    BackgroundApi,
    'setStartWithWindows' | 'setStartInTray' | 'openStartupApps'
  >,
  {
    commands,
    onError,
    reload,
    drop,
  }: {
    /** Ctrl+K gets Turn on and Turn off Start with Windows. */
    commands: Pick<CommandRegistry, 'add'>;
    onError: (error: unknown) => void;
    /** Asks main again, after a change it refused. */
    reload: () => void;
    /** Drops answers to loads sent before a change. */
    drop: () => void;
  },
) {
  const heading = el('h3', {
    className: 'settings-subhead',
    textContent: 'Start with Windows',
  });
  const on = el('input', { type: 'checkbox', id: 'start-with-windows' });
  const inTray = el('input', { type: 'checkbox', id: 'start-in-tray' });
  const help = el('p', { className: 'settings-intro' });
  help.setAttribute('aria-live', 'polite');
  const openStartup = button('Open Startup apps', () => api.openStartupApps());
  openStartup.id = 'open-startup-apps';
  const part = el(
    'div',
    { className: 'settings-fields start-up-setting' },
    heading,
    el('label', { className: 'setting-check' }, on, START_UP_LABEL),
    el(
      'label',
      { className: 'setting-check start-up-sub' },
      inTray,
      START_IN_TRAY_LABEL,
    ),
    help,
    openStartup,
  );
  let state: StartUpState | undefined;

  function draw(next: StartUpState | undefined): void {
    state = next;
    part.hidden = !next;
    if (!next) return;
    on.checked = next.on;
    inTray.checked = next.inTray;
    // Start in the tray only matters while Ariadne starts with Windows.
    inTray.disabled = !next.on;
    help.textContent = startUpHelp(next);
    const hiding =
      !next.turnedOffInWindows && document.activeElement === openStartup;
    openStartup.hidden = !next.turnedOffInWindows;
    // Turned back on in Windows: the button goes, focus stays nearby.
    if (hiding) on.focus();
  }

  const send = (change: Partial<StartUpState>, write: Promise<void>) => {
    if (state) draw({ ...state, ...change });
    // An older load's answer must not undo this choice.
    drop();
    write.catch((error: unknown) => {
      onError(error);
      reload();
    });
  };
  const turn = (value: boolean) =>
    send({ on: value }, api.setStartWithWindows(value));
  on.addEventListener('change', () => turn(on.checked));
  inTray.addEventListener('change', () => {
    const value = inTray.checked;
    send({ inTray: value }, api.setStartInTray(value));
  });

  const keywords = ['sign in', 'startup', 'login', 'boot', 'launch', 'tray'];
  commands.add(
    {
      id: 'app.startWithWindows.on',
      title: 'Turn on Start with Windows',
      keywords,
      enabled: () => state?.on === false,
      run: () => turn(true),
    },
    {
      id: 'app.startWithWindows.off',
      title: 'Turn off Start with Windows',
      keywords,
      enabled: () => state?.on === true,
      run: () => turn(false),
    },
  );

  return { part, draw: (next: BackgroundState) => draw(next.startUp) };
}
