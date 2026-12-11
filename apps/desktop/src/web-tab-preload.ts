import { contextBridge, ipcRenderer } from 'electron';
// Asks main for the styles that hide the page's ads, as the page loads and
// grows (`ad-block-setup.ts`); main answers only while blocking is on there.
import '@ghostery/adblocker-electron-preload';
import { WEB_NOTIFICATION_CLICK_CHANNEL } from './browser-tabs/channels.ts';

/*
 * Runs in every web tab's page, in a world of its own apart from the page's
 * scripts. Electron shows a page's notifications on the desktop itself, but
 * a click on one only reaches the page; this tells main about the click, so
 * the tab comes forward as in other browsers. It exposes nothing to the page.
 */

/**
 * Runs in the page's own world before its scripts: `Notification` keeps
 * working as it did, and each one made also tells `clicked` about a click
 * that came from the system (`isTrusted`), which a page can't fake. The
 * functions it calls are kept before the page can replace them.
 */
function watchNotifications(clicked: () => void): void {
  const Native = window.Notification as typeof Notification | undefined;
  if (typeof Native !== 'function') return;
  const construct = Reflect.construct;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with `.call` on each notification
  const listen = EventTarget.prototype.addEventListener;
  const onClick = (event: Event) => {
    if (event.isTrusted) clicked();
  };
  window.Notification = new Proxy(Native, {
    construct(target, args, newTarget) {
      const made = construct(target, args, newTarget) as Notification;
      listen.call(made, 'click', onClick);
      return made;
    },
  });
}

contextBridge.executeInMainWorld({
  func: watchNotifications,
  args: [() => ipcRenderer.send(WEB_NOTIFICATION_CLICK_CHANNEL)],
});
