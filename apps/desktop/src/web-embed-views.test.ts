import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { WebPreferences } from 'electron';

/** A stand-in for an Electron session, recording what is set on it. */
class FakeSession extends EventEmitter {
  userAgent =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Ariadne/0.1.0 Electron/39.0.0 Safari/537.36';
  setPermissionRequestHandler = vi.fn();
  setPermissionCheckHandler = vi.fn();
  setDevicePermissionHandler = vi.fn();
  setProxy = vi.fn(() => Promise.resolve());
  protocol = { handle: vi.fn() };
  getUserAgent = () => this.userAgent;
  setUserAgent = vi.fn((agent: string) => {
    this.userAgent = agent;
  });
}
const sessions = new Map<string, FakeSession>();
const app = Object.assign(new EventEmitter(), { getName: () => 'Ariadne' });

vi.mock('electron', () => ({
  app,
  session: {
    fromPartition: (name: string) => {
      if (!sessions.has(name)) sessions.set(name, new FakeSession());
      return sessions.get(name);
    },
  },
}));

const {
  embedMayNavigate,
  guardWebEmbedView,
  isWebEmbed,
  lockWebEmbedView,
  setUpWebEmbedSession,
} = await import('./web-embed-views.ts');
const { allowEmbeddedViews, setUpEmbeddedViews } =
  await import('./embedded-views.ts');

const PARTITION = 'persist:web-embeds';
const SRC = 'https://thomas.itch.io/labyrinth';

describe('web embed views', () => {
  it('locks a web embed down, whatever the page asked for', () => {
    const preferences: WebPreferences = {
      nodeIntegration: true,
      preload: '/tmp/evil.js',
      webSecurity: false,
      webviewTag: true,
    };
    expect(
      lockWebEmbedView(preferences, { src: SRC, partition: PARTITION }),
    ).toBe(true);
    expect(preferences).toEqual({
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
    });
  });

  it('refuses views that are not web addresses in the embeds’ session', () => {
    const lock = (params: Record<string, string>) =>
      lockWebEmbedView({}, params);
    expect(lock({ src: 'http://localhost:8080/', partition: PARTITION })).toBe(
      true,
    );
    expect(lock({ src: SRC })).toBe(false);
    expect(lock({ src: SRC, partition: 'artifacts-web' })).toBe(false);
    expect(lock({ src: SRC, partition: 'persist:browser' })).toBe(false);
    expect(lock({ src: 'file:///etc/passwd', partition: PARTITION })).toBe(
      false,
    );
    expect(lock({ src: 'ariadne-file://files/x', partition: PARTITION })).toBe(
      false,
    );
  });

  it('lets a window attach artifacts and web embeds, and nothing else', () => {
    const window = new EventEmitter();
    allowEmbeddedViews(window as never);
    const attach = (params: Record<string, string>) => {
      const event = { preventDefault: vi.fn() };
      window.emit('will-attach-webview', event, {}, params);
      return !event.preventDefault.mock.calls.length;
    };
    expect(attach({ src: SRC, partition: PARTITION })).toBe(true);
    expect(
      attach({
        src: 'ariadne-artifact://artifact/3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10',
        partition: 'artifacts',
      }),
    ).toBe(true);
    expect(attach({ src: SRC, partition: 'artifacts' })).toBe(false);
    expect(attach({ src: SRC })).toBe(false);
  });

  it('keeps an embed and its frames on web pages', () => {
    expect(embedMayNavigate('https://itch.io/games', true)).toBe(true);
    expect(embedMayNavigate('http://localhost:8080/', true)).toBe(true);
    expect(embedMayNavigate('about:blank', true)).toBe(true);
    expect(embedMayNavigate('blob:https://itch.io/1', false)).toBe(true);
    expect(embedMayNavigate('blob:https://itch.io/1', true)).toBe(false);
    expect(embedMayNavigate('data:text/html,hi', true)).toBe(false);
    expect(embedMayNavigate('file:///etc/passwd', true)).toBe(false);
    expect(embedMayNavigate('file:///etc/passwd', false)).toBe(false);
    expect(embedMayNavigate('ariadne-file://files/x', false)).toBe(false);
    expect(embedMayNavigate('chrome://gpu', false)).toBe(false);
  });

  it('allows fullscreen only, no devices, no downloads, and a plain user agent', () => {
    sessions.clear();
    setUpWebEmbedSession();
    const target = sessions.get(PARTITION)!;
    const [[request]] = target.setPermissionRequestHandler.mock.calls as [
      [(c: unknown, p: string, done: (ok: boolean) => void) => void],
    ];
    const answers = ['fullscreen', 'media', 'geolocation', 'notifications'].map(
      (permission) => {
        const done = vi.fn();
        request(undefined, permission, done);
        return done.mock.calls[0]![0] as boolean;
      },
    );
    expect(answers).toEqual([true, false, false, false]);
    const [[devices]] = target.setDevicePermissionHandler.mock.calls as [
      [() => boolean],
    ];
    expect(devices()).toBe(false);
    const usb = vi.fn();
    target.emit('select-usb-device', { preventDefault: vi.fn() }, {}, usb);
    expect(usb).toHaveBeenCalledWith();
    const download = { preventDefault: vi.fn() };
    target.emit('will-download', download);
    expect(download.preventDefault).toHaveBeenCalled();
    expect(target.userAgent).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
    );
  });

  it('guards views in the embeds’ session as web pages, and any other as an artifact', () => {
    sessions.clear();
    sessions.set(PARTITION, new FakeSession());
    app.removeAllListeners();
    setUpEmbeddedViews({ call: vi.fn() } as never);
    const view = (partition: string) =>
      Object.assign(new EventEmitter(), {
        session: sessions.get(partition)!,
        getType: () => 'webview',
        setWebRTCIPHandlingPolicy: vi.fn(),
        setWindowOpenHandler: vi.fn(),
      });
    const embed = view(PARTITION);
    // Sessions come from the same partition name, so this is the embeds' one.
    expect(isWebEmbed(embed as never)).toBe(true);
    app.emit('web-contents-created', {}, embed);
    expect(embed.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith(
      'default_public_interface_only',
    );
    const [[open]] = embed.setWindowOpenHandler.mock.calls as [[() => unknown]];
    expect(open()).toEqual({ action: 'deny' });
    const onward = {
      url: 'https://itch.io/',
      isMainFrame: true,
      preventDefault: vi.fn(),
    };
    embed.emit('will-frame-navigate', onward);
    expect(onward.preventDefault).not.toHaveBeenCalled();
    const local = {
      ...onward,
      url: 'file:///etc/passwd',
      preventDefault: vi.fn(),
    };
    embed.emit('will-frame-navigate', local);
    expect(local.preventDefault).toHaveBeenCalled();
    const redirect = { ...local, preventDefault: vi.fn() };
    embed.emit('will-redirect', redirect);
    expect(redirect.preventDefault).toHaveBeenCalled();
    const nested = { preventDefault: vi.fn() };
    embed.emit('will-attach-webview', nested);
    expect(nested.preventDefault).toHaveBeenCalled();

    const other = view('artifacts');
    app.emit('web-contents-created', {}, other);
    expect(other.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith(
      'disable_non_proxied_udp',
    );
  });

  it('guards a view handed to it directly', () => {
    const contents = Object.assign(new EventEmitter(), {
      setWebRTCIPHandlingPolicy: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    });
    guardWebEmbedView(contents as never);
    const bluetooth = vi.fn();
    contents.emit(
      'select-bluetooth-device',
      { preventDefault: vi.fn() },
      [],
      bluetooth,
    );
    expect(bluetooth).toHaveBeenCalledWith('');
  });
});
