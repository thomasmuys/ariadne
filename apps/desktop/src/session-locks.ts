import {
  app,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';

/*
 * What the app's own web sessions (artifacts, web embeds, browser profiles)
 * have in common.
 */

/** A user agent without Electron's and the app's names, which some sites refuse. */
export function plainUserAgent(agent: string): string {
  const hidden = ['Electron/', `${app.getName()}/`];
  return agent
    .split(' ')
    .filter((part) => !hidden.some((name) => part.startsWith(name)))
    .join(' ');
}

/**
 * Replaces a view's preferences with `locked`, whatever the page asked for:
 * no key it set (a preload, Node, web security) survives into the view.
 * Every embedded view is sandboxed, with no Node and no webviews of its own.
 */
export function lockPreferences(
  preferences: WebPreferences,
  locked: Pick<WebPreferences, 'partition' | 'preload' | 'spellcheck'>,
): void {
  for (const key of Object.keys(preferences)) {
    delete (preferences as Record<string, unknown>)[key];
  }
  Object.assign(preferences, {
    ...locked,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    disableDialogs: true,
    navigateOnDragDrop: false,
  } satisfies WebPreferences);
}

/** No Bluetooth device for a view: Electron would pick the first it finds. */
export function refuseBluetooth(contents: WebContents): void {
  contents.on('select-bluetooth-device', (event, _devices, callback) => {
    event.preventDefault();
    callback('');
  });
}

/**
 * No USB, HID or serial device for the session's pages, chosen or not.
 * Electron would otherwise hand one over without asking.
 */
export function refuseDevices(target: Session): void {
  target.setDevicePermissionHandler(() => false);
  target.on('select-hid-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
  target.on('select-serial-port', (event, _ports, _contents, callback) => {
    event.preventDefault();
    callback('');
  });
  target.on('select-usb-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
}
