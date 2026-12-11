import { readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  webContents,
  type Session,
  type WebContents,
} from 'electron';
import type { ExtensionService } from './extension-service.ts';
import {
  installQuestion,
  isStoreFolder,
  mayCallStore,
  newestVersionFolder,
  STORE_ORIGIN,
  storeFolderOf,
} from './web-store.ts';

/** How often extensions from the store look for a new version. */
const UPDATE_EVERY_MS = 5 * 60 * 60 * 1000;
/** How often the app checks whether a profile is due. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

/** What the store's support tells `beforeInstall` (its `ExtensionInstallDetails`, not exported). */
interface InstallDetails {
  localizedName: string;
  manifest: unknown;
  icon: Electron.NativeImage;
  browserWindow?: BrowserWindow;
  frame: Electron.WebFrameMain;
}

/** What the store support needs from the rest of the browser. */
export interface WebStoreHost {
  service(): ExtensionService<Session>;
  /** Whether `contents` is one of the user's tabs (not an agent's). */
  isUserTab(contents: WebContents): boolean;
  /** A profile's name as the user sees it. */
  profileName(profile: string): string;
  /** Readies a session for extensions (their buttons and popups) before one installs. */
  prepare(session: Session): Promise<void>;
}

/** Installing, updating and removing extensions from the Chrome Web Store, per profile. */
export interface WebStore {
  /** Where the store keeps a profile's extensions. */
  folderOf(profile: string): string;
  /** Loads an extension from its store folder: the newest version in it. */
  load(session: Session, folder: string): Promise<Electron.Extension>;
  /** Deletes an extension's store folder. */
  discard(folder: string): Promise<void>;
  /**
   * Lets the store's pages install into the profile's session, and keeps
   * its extensions up to date. Resolves once a store page can install.
   */
  enable(profile: string, session: Session): Promise<void>;
}

/**
 * Chrome Web Store support (`electron-chrome-web-store`): Add to Chrome on
 * a store page asks the user, then installs into the tab's profile; the
 * profile's store extensions look for updates when it opens and every few
 * hours. The extension service keeps the list: it hears what each session
 * loads and stops. The module is loaded the first time a profile opens.
 */
export function setUpWebStore(host: WebStoreHost): WebStore {
  const root = join(app.getPath('userData'), 'browser-store-extensions');
  const folderOf = (profile: string) => join(root, profile);
  const enabled = new Map<string, Promise<void>>();
  /** When each profile last looked for updates. */
  const checked = new Map<string, { session: Session; at: number }>();
  let module: Promise<typeof import('electron-chrome-web-store')> | undefined;
  const loadModule = () => (module ??= import('electron-chrome-web-store'));

  async function update(profile: string, session: Session): Promise<void> {
    checked.set(profile, { session, at: Date.now() });
    const { updateExtensions } = await loadModule();
    try {
      await updateExtensions(updatingSession(host, profile, session, folderOf));
    } catch (error) {
      // Offline, say: the next check tries again.
      console.warn('Could not update browser extensions', error);
    }
  }

  const timer = setInterval(() => {
    for (const [profile, { session, at }] of checked) {
      if (Date.now() - at >= UPDATE_EVERY_MS) void update(profile, session);
    }
  }, CHECK_EVERY_MS);
  timer.unref();

  async function enable(profile: string, session: Session): Promise<void> {
    const extensions = session.extensions;
    extensions.on('extension-loaded', (_event, extension) => {
      const folder = storeFolderOf(extension.path, folderOf(profile));
      if (folder) host.service().installed(profile, folder, extension);
    });
    extensions.on('extension-unloaded', (_event, extension) => {
      host.service().unloaded(profile, extension.id);
    });
    const { installChromeWebStore } = await loadModule();
    await guardingStoreCalls(host, () =>
      installChromeWebStore({
        session,
        extensionsPath: folderOf(profile),
        // The extension service loads them, and updates come from `update`.
        loadExtensions: false,
        autoUpdate: false,
        beforeInstall: (details) => askToInstall(host, profile, details),
      }),
    );
    // A store page that opened before its support was ready lacks it.
    for (const contents of webContents.getAllWebContents()) {
      if (contents.session !== session) continue;
      if (contents.getURL().startsWith(`${STORE_ORIGIN}/`)) contents.reload();
    }
    // Waits for the extensions turned on to load first.
    setTimeout(() => void update(profile, session), 10_000).unref();
  }

  return {
    folderOf,
    async load(session, folder) {
      const version = newestVersionFolder(await readdir(folder));
      if (!version) throw new Error('Its files are missing. Install it again.');
      return session.extensions.loadExtension(join(folder, version));
    },
    async discard(folder) {
      if (!isStoreFolder(folder, root)) return;
      await rm(folder, { recursive: true, force: true });
    },
    enable(profile, session) {
      let ready = enabled.get(profile);
      if (!ready) {
        ready = enable(profile, session);
        enabled.set(profile, ready);
        // A failed setup is tried again the next time it is asked for.
        ready.catch(() => enabled.delete(profile));
      }
      return ready;
    },
  };
}

/**
 * Before a store page installs an extension: only the user's own tabs
 * install, into a profile with room, once the user says yes.
 */
async function askToInstall(
  host: WebStoreHost,
  profile: string,
  details: InstallDetails,
): Promise<{ action: 'allow' | 'deny' }> {
  const deny = { action: 'deny' } as const;
  const contents = webContents.fromFrame(details.frame);
  if (details.frame.origin !== STORE_ORIGIN) return deny;
  if (!contents || !host.isUserTab(contents)) return deny;
  const window = details.browserWindow ?? BrowserWindow.getFocusedWindow();
  const name = host.profileName(profile);
  const show = (options: Electron.MessageBoxOptions) =>
    window
      ? dialog.showMessageBox(window, options)
      : dialog.showMessageBox(options);
  if (host.service().isFull(profile)) {
    await show({
      type: 'info',
      message: `${name} has as many extensions as it can keep.`,
      detail: 'Remove one in Settings › Browser › Extensions first.',
    });
    return deny;
  }
  const { message, detail } = installQuestion(
    details.localizedName,
    name,
    details.manifest,
  );
  const { response } = await show({
    type: 'question',
    title: 'Add extension',
    message,
    detail,
    ...(details.icon.isEmpty() ? {} : { icon: details.icon }),
    buttons: ['Add extension', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return deny;
  await host.prepare(contents.session);
  return { action: 'allow' };
}

/**
 * Registers the store support's calls from pages (which it does once, the
 * first time it is set up) behind `mayCallStore`: only the store's exact
 * origin, and only the user's own tabs install or remove.
 */
function guardingStoreCalls<T>(host: WebStoreHost, setUp: () => T): T {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    handle(channel, (event, ...args: unknown[]) => {
      const origin = event.senderFrame?.origin;
      if (!mayCallStore(channel, origin, host.isUserTab(event.sender))) return;
      return listener(event, ...args) as unknown;
    });
  };
  try {
    // It registers before its first `await`.
    return setUp();
  } finally {
    ipcMain.handle = handle;
  }
}

/**
 * The session as the store's updater sees it: only the profile's store
 * extensions, and the stop before loading a new version announced to the
 * extension service, so it isn't taken for a removal. A new version is not
 * loaded for an extension turned off or removed meanwhile. One that fails
 * to load is deleted and the old one runs again; failing that, the
 * extension stays stopped, saying why.
 */
function updatingSession(
  host: WebStoreHost,
  profile: string,
  session: Session,
  folderOf: (profile: string) => string,
): Session {
  const real = session.extensions;
  const root = folderOf(profile);
  /** The version each extension ran before its update, to fall back on. */
  const before = new Map<string, string>();
  const extensions: Pick<
    Electron.Extensions,
    'getAllExtensions' | 'getExtension' | 'removeExtension' | 'loadExtension'
  > = {
    getAllExtensions: () =>
      real.getAllExtensions().filter((e) => storeFolderOf(e.path, root)),
    getExtension: (id) => real.getExtension(id),
    removeExtension(id) {
      const running = real.getExtension(id);
      if (!running) return;
      before.set(dirname(running.path), running.path);
      host.service().expectUnload(profile, id);
      real.removeExtension(id);
    },
    async loadExtension(path, options) {
      const folder = storeFolderOf(path, root);
      if (!folder) throw new Error('Not a store extension');
      const service = host.service();
      if (!service.isOn(profile, folder)) {
        // Removed meanwhile: the download put its folder back.
        if (!service.isListed(profile, folder)) {
          await rm(folder, { recursive: true, force: true });
        }
        throw new Error('Turned off or removed while it updated');
      }
      try {
        return await real.loadExtension(path, options);
      } catch (error) {
        await rm(path, { recursive: true, force: true });
        const old = before.get(folder);
        const back = old
          ? await real.loadExtension(old, options).catch(() => undefined)
          : undefined;
        if (!back) service.failed(profile, folder, error);
        // Rejecting keeps the updater from deleting the old version.
        throw error;
      }
    },
  };
  // The updater reads nothing else of the session.
  return { extensions } as unknown as Session;
}
