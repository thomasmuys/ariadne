import { app, shell } from 'electron';
import { join } from 'node:path';
import { registerAppSchemes, setUpSession } from './web-session.ts';
import { setUpTheme } from './app-theme.ts';
import { setUpUpdates } from './app-updates.ts';
import { AppWindows } from './app-windows.ts';
import { handleBackups } from './backups.ts';
import { handleFiles } from './files/handlers.ts';
import { handleCsv } from './csv/setup.ts';
import { setUpBrowserTabs } from './browser-tabs/browser-tabs.ts';
import { handleLaunchLinks } from './browser-tabs/outside-links.ts';
import { setUpHistoryButtons } from './app-history/history-buttons.ts';
import { setUpAppMenu } from './app-menu/setup.ts';
import { CaptureWindow } from './capture-window.ts';
import { handleDesktopActions } from './desktop-actions.ts';
import { setUpDiagnostics } from './diagnostics/setup.ts';
import { setUpResources } from './resources/setup.ts';
import { handleHelp } from './help/setup.ts';
import { bridgeHost } from './host-bridge.ts';
import { HostClient } from './host-client.ts';
import { createHostLauncher } from './host-start.ts';
import { handleMail } from './mail/setup.ts';
import { handleProjectFiles } from './project-files/handlers.ts';
import { handleSharedFiles } from './shared-files/handlers.ts';
import { setUpQuickCapture } from './quick-capture.ts';
import { setUpRunNotices } from './run-notices/setup.ts';
import { setUpTaskReminders } from './task-reminders/setup.ts';
import { setUpSentLaterNotices } from './mail/sent-later.ts';
import { setUpMeetingAlerts } from './meeting-alerts/setup.ts';
import { setUpBackground } from './background/setup.ts';
import { setUpNoticePause } from './notices/pause-setup.ts';

/**
 * Electron main process. Finds or starts the host, keeps one connection to it,
 * and wires the windows, quick capture, the theme and updates to it. Each of
 * those lives in its own module; this file only puts them together and runs
 * the app's start and quit.
 */
registerAppSchemes();

function run(): void {
  const launcher = createHostLauncher();
  const client = new HostClient({
    endpoint: launcher.endpoint,
    // Replaces a host this app started once it hangs.
    onUnresponsive: (endpoint) => launcher.reportUnresponsive(endpoint),
  });
  /** Quick capture: a small window the global hotkey opens over any app. */
  const capture = new CaptureWindow();
  const windows = new AppWindows({
    // Quit, or stay in the tray (background/). Made once the app is set up.
    onAllClosed: (last) => background.allClosed(last),
    hideOnClose: (window) => background.hidesOnClose(window),
    onHiddenOnClose: (window) => background.hiddenOnClose(window),
    stateFile: join(app.getPath('userData'), 'window-state.json'),
    // Windows open only once the app is ready, after the tabs are set up.
    openWebLink: (window, url) => browserTabs.openLink(window, url),
  });

  // First, so what the other parts log reaches Settings > Diagnostics.
  setUpDiagnostics({ windows, client });
  setUpResources({ windows, client });
  const bridge = bridgeHost({ windows, capture, client });
  const pause = setUpNoticePause(windows);
  const notifier = setUpRunNotices({
    windows,
    client,
    showing: bridge.showing,
    pause,
  });
  setUpTaskReminders({ client, notifier });
  setUpSentLaterNotices({ client, notifier });
  setUpMeetingAlerts({
    client,
    notifier,
    openCall: (url) =>
      void shell
        .openExternal(url)
        .catch((error: unknown) =>
          console.warn('[meeting alerts] could not open the call', error),
        ),
  });
  handleDesktopActions({ windows, client });
  handleBackups({ windows, client });
  handleFiles({ windows, client });
  handleCsv(windows);
  handleHelp(windows);
  handleProjectFiles({ windows, client });
  handleSharedFiles({ windows, client });
  handleMail({ windows, client });
  const browserTabs = setUpBrowserTabs(windows, client);
  setUpHistoryButtons(windows, browserTabs.stepTab);
  const updates = setUpUpdates({
    windows,
    client,
    launcher,
    // An update begun in the tray comes back there.
    inTray: () => background.inTray(),
    notifier,
  });
  /** Set once the app is ready, before the first window. */
  let appMenu: { rebuild(): void } | undefined;
  const quickCapture = setUpQuickCapture({
    windows,
    capture,
    frontPage: browserTabs.frontPage,
    onShortcutChange: () => {
      appMenu?.rebuild();
      background.refresh();
    },
  });
  const background = setUpBackground({
    windows,
    client,
    capture,
    quickCapture: () => quickCapture.show(),
    captureKey: () => quickCapture.accelerator(),
    updates,
    pause,
  });
  setUpTheme({ windows, capture, client });

  // A second launch focuses this instance instead, opening the links it
  // carries (Ariadne as the default browser) in new tabs.
  const openLaunchLinks = handleLaunchLinks({
    // Every window waiting in the tray comes back, as from its icon.
    focus: () => windows.showHidden() || windows.focus(),
    create: () => windows.create(),
    open: (links) => browserTabs.openOutsideLinks(links),
  });

  void app.whenReady().then(() => {
    setUpSession(client, (contents) => windows.isOwnContents(contents));
    client.start();
    quickCapture.start();
    appMenu = setUpAppMenu({
      windows,
      quickCapture: quickCapture.show,
      captureKey: quickCapture.accelerator,
      quit: () => background.quit(),
    });
    background.start();
    background.openFirstWindow();
    openLaunchLinks();
    app.on('activate', () => {
      if (windows.count === 0) windows.create();
    });
  });

  // Closing the last window quits or stays in the tray as
  // `background.allClosed` decides; without a listener Electron would quit.
  app.on('window-all-closed', () => undefined);

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    background.setQuitting(true);
    event.preventDefault();
    // Save every window's edits while the host connection is still open.
    void windows.saveAll().then(async (quit) => {
      if (!quit) {
        quitting = false;
        background.setQuitting(false);
        return;
      }
      updates.pauseTrial();
      client.stop();
      await launcher.stop().catch(() => undefined);
      app.quit();
    });
  });
}

// One app instance per user, so two instances never race to start a host.
if (app.requestSingleInstanceLock()) {
  run();
} else {
  app.quit();
}
