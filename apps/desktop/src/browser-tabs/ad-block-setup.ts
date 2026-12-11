import { readFile, stat, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  app,
  ipcMain,
  net,
  type OnBeforeRequestListenerDetails,
  type Session,
  type WebContents,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import { AdBlockStore, parseAdBlockAction } from './ad-block.ts';
import { AdBlockEngine } from './ad-block-engine.ts';
import {
  downloadLists,
  MAX_ENGINE_BYTES,
  type ListTexts,
} from './ad-block-lists.ts';
import {
  cosmeticsFor,
  matchRequest,
  parseDomNames,
  type RequestVerdict,
} from './ad-block-match.ts';
import {
  AD_BLOCK_ACTION_CHANNEL,
  AD_BLOCK_CHANNEL,
  GET_AD_BLOCK_CHANNEL,
} from './channels.ts';

/** What the page preload (`@ghostery/adblocker-electron-preload`) asks main. */
const INJECT_CHANNEL = '@ghostery/adblocker/inject-cosmetic-filters';
const MUTATION_CHANNEL = '@ghostery/adblocker/is-mutation-observer-enabled';
/** The worker that parses the lists, bundled next to main (`build.mjs`). */
const WORKER_FILE = join(import.meta.dirname, 'ad-block-worker.mjs');
/** Longest settings file read: 500 sites of the longest names fit. */
const MAX_SETTINGS_FILE_CHARS = 160 * 1024;
/** Most memory the worker may use: the default lists need about 150 MB. */
const WORKER_MEMORY_MB = 512;

export interface AdBlocking {
  /** Has a profile's session block requests while blocking is on. */
  hook(session: Session): void;
}

/**
 * Ad and tracker blocking in every profile, agents' too: requests from a
 * tab's page are matched against the filter lists unless blocking is off
 * everywhere or for the page's site, and the page preload asks here for
 * the styles that hide ads. The setting and the sites where it is off are
 * kept in a file; the lists in another, downloaded again every few days.
 */
export function setUpAdBlocking(
  windows: AppWindows,
  /** The tab a page is, the user's or an agent's; anything else gets no help hiding ads. */
  findTab: (contents: WebContents) => unknown,
): AdBlocking {
  const isTab = (contents: WebContents) => findTab(contents) !== undefined;
  const sessions = new Set<Session>();
  const engine = new AdBlockEngine(
    engineDeps((result) => store().listsLoaded(result)),
  );
  let made: AdBlockStore | undefined;

  const verdict = (details: OnBeforeRequestListenerDetails): RequestVerdict => {
    const filters = engine.engine;
    const contents = details.webContents;
    // Extensions' own work and service workers have no page to judge by.
    if (!filters || !contents || contents.isDestroyed()) return {};
    const page = contents.getURL();
    if (!store().blocksOn(page)) return {};
    try {
      return matchRequest(filters, {
        id: details.id,
        url: details.url,
        resourceType: details.resourceType,
        sourceUrl: details.referrer || page,
      });
    } catch (error) {
      // A request the lists can't judge loads rather than hangs.
      console.warn('Could not check a request against the filter lists', error);
      return {};
    }
  };

  /** Listens to requests only while blocking is on, so off costs nothing. */
  const apply = (session: Session) => {
    if (store().on) {
      session.webRequest.onBeforeRequest((details, callback) => {
        callback(verdict(details));
      });
    } else {
      session.webRequest.onBeforeRequest(null);
    }
  };

  function store(): AdBlockStore {
    if (made) return made;
    const file = join(app.getPath('userData'), 'browser-ad-blocking.json');
    const created = new AdBlockStore({
      saved: readJsonFile(file, MAX_SETTINGS_FILE_CHARS),
      save(data) {
        try {
          writeJsonFile(file, data);
        } catch (error) {
          // The choice holds this session; only remembering it failed.
          console.warn('Could not save ad blocking', error);
        }
      },
    });
    made = created;
    let wasOn = created.on;
    created.onChange(() => {
      if (created.on !== wasOn) {
        wasOn = created.on;
        if (created.on) engine.start();
        else engine.stop();
        for (const session of sessions) apply(session);
      }
      windows.send(AD_BLOCK_CHANNEL, created.state());
    });
    if (created.on) engine.start();
    return created;
  }

  ipcMain.handle(INJECT_CHANNEL, (event, _url: unknown, message: unknown) => {
    const filters = engine.engine;
    const contents = event.sender;
    // Only a tab's own page, never a frame inside it or another window.
    if (!filters || event.senderFrame !== contents.mainFrame) return;
    if (!isTab(contents)) return;
    const url = contents.getURL();
    if (!store().blocksOn(url)) return;
    const dom = message === undefined ? undefined : parseDomNames(message);
    if (message !== undefined && !dom) return;
    const cosmetics = cosmeticsFor(filters, url, dom, {
      frameId: event.frameId,
      processId: event.processId,
    });
    if (!cosmetics) return;
    if (cosmetics.styles) {
      contents
        .insertCSS(cosmetics.styles, { cssOrigin: 'user' })
        .catch(() => undefined);
    }
    for (const script of cosmetics.scripts) {
      // No user gesture: a script from the lists may not open popups.
      // The page may have gone meanwhile; its scripts are not ours to report.
      contents.executeJavaScript(script, false).catch(() => undefined);
    }
  });
  ipcMain.handle(
    MUTATION_CHANNEL,
    (event) =>
      isTab(event.sender) &&
      store().blocksOn(event.sender.getURL()) &&
      engine.engine?.config.enableMutationObserver === true,
  );

  windows.handle(GET_AD_BLOCK_CHANNEL, () => store().state());
  windows.handle(AD_BLOCK_ACTION_CHANNEL, (_event, value) => {
    const action = parseAdBlockAction(value);
    if (!action) throw new Error('Not an ad blocking action');
    store().act(action);
  });

  return {
    hook(session) {
      if (sessions.has(session)) return;
      sessions.add(session);
      apply(session);
    },
  };
}

/**
 * The engine's file in the app's data folder, the lists from the network
 * through Chromium's stack (so a system proxy applies) and their parsing
 * in a worker.
 */
function engineDeps(
  onLoaded: (result: { at: Date } | { error: string }) => void,
): ConstructorParameters<typeof AdBlockEngine>[0] {
  const file = () =>
    join(app.getPath('userData'), 'browser-ad-block-engine.bin');
  return {
    async readFile() {
      const path = file();
      const info = await stat(path).catch(() => undefined);
      if (!info || info.size > MAX_ENGINE_BYTES) return undefined;
      const bytes = await readFile(path);
      return { bytes: new Uint8Array(bytes), savedAt: info.mtimeMs };
    },
    async writeFile(bytes) {
      const path = file();
      await writeFile(`${path}.tmp`, bytes);
      await rename(`${path}.tmp`, path);
    },
    download: () => downloadLists((url, init) => net.fetch(url, init)),
    build: buildInWorker,
    now: () => Date.now(),
    later(run, ms) {
      const timer = setTimeout(run, ms);
      timer.unref();
      return () => clearTimeout(timer);
    },
    onLoaded,
  };
}

/** Parses the lists in a worker of its own, which ends once it answered. */
function buildInWorker(texts: ListTexts): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_FILE, {
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    });
    worker.unref();
    worker.once('message', (bytes: Uint8Array) => {
      resolve(bytes);
      void worker.terminate();
    });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      reject(new Error(`Reading the filter lists stopped (${code})`));
    });
    worker.postMessage(texts);
  });
}
