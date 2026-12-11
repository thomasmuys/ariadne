import { app } from 'electron';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { HostLauncher, type HostRuntime } from './host-launcher.ts';
import {
  pruneHostRuntimes,
  stageHostRuntime,
  windowsRuntimeRoot,
  type StagedRuntime,
} from './host-runtime.ts';
import type { WatchdogRuntime } from './updates.ts';

const requireFromHere = createRequire(import.meta.url);

/** The launcher that finds this user's host, or starts one when none answers. */
export function createHostLauncher(): HostLauncher {
  const runtime = stagedRuntime();
  return new HostLauncher({
    dataDir:
      process.env.ARIADNE_DATA_DIR ?? join(app.getPath('home'), '.ariadne'),
    ...hostRuntime(),
    ...(runtime ? { runtime } : {}),
  });
}

/**
 * The rollback watchdog runs from the same copy as the host: the installer
 * neither stops it nor replaces its files.
 */
export async function watchdogRuntime(): Promise<WatchdogRuntime | undefined> {
  const staged = await stageRuntime(hostRuntime().hostEntry);
  return {
    nodePath: staged.nodePath,
    script: staged.relocate(join(import.meta.dirname, 'rollback-watchdog.mjs')),
  };
}

/**
 * How to run the host. It always runs as its own process, on the Node 24 that
 * ships inside Electron (`ELECTRON_RUN_AS_NODE`), unless `ARIADNE_NODE` names
 * another Node. Packaged builds use the bundled host next to the app. Node
 * keeps the host's compiled code in the app's folder, so every start after
 * the first skips compiling it (#869).
 */
function hostRuntime(): {
  hostEntry: string;
  nodePath: string;
  env: Record<string, string>;
} {
  const packagedHost = join(import.meta.dirname, 'host');
  const hostEntry = app.isPackaged
    ? join(packagedHost, 'main.mjs')
    : requireFromHere.resolve('@ariadne/host/main');
  const compileCache = {
    NODE_COMPILE_CACHE: join(app.getPath('userData'), 'host-code-cache'),
  };
  const env: Record<string, string> = app.isPackaged
    ? {
        ...compileCache,
        ARIADNE_MIGRATIONS_DIR: join(packagedHost, 'drizzle'),
        ARIADNE_HOST_VERSION: app.getVersion(),
      }
    : compileCache;
  const node = process.env.ARIADNE_NODE;
  if (node) return { hostEntry, nodePath: node, env };
  return {
    hostEntry,
    nodePath: process.execPath,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

/**
 * Installed Windows builds run the host from a copy outside the install
 * folder (see host-runtime.ts), so an update can replace the app while the
 * host finishes agent runs. Other builds, and a copy that fails, run it in
 * place.
 */
function stagedRuntime(): (() => Promise<HostRuntime>) | undefined {
  if (!app.isPackaged || process.platform !== 'win32') return undefined;
  if (process.env.ARIADNE_NODE) return undefined;
  const root = runtimeRoot();
  return async () => {
    const inPlace = hostRuntime();
    try {
      const staged = await stageRuntime(inPlace.hostEntry);
      // We only start a host when none answers, so the others are unused;
      // one still in use is left whole.
      await pruneHostRuntimes(root, staged.name);
      const env = { ...inPlace.env };
      if (env.ARIADNE_MIGRATIONS_DIR) {
        env.ARIADNE_MIGRATIONS_DIR = staged.relocate(
          env.ARIADNE_MIGRATIONS_DIR,
        );
      }
      return {
        hostEntry: staged.relocate(inPlace.hostEntry),
        nodePath: staged.nodePath,
        env,
        canOutliveApp: true,
      };
    } catch (error) {
      console.warn('[main] running the host from the install folder', error);
      return inPlace;
    }
  };
}

function runtimeRoot(): string {
  return windowsRuntimeRoot(process.env, app.getPath('home'), 'ariadne');
}

/** This build's copy outside the install folder (made at its first use). */
function stageRuntime(hostEntry: string): Promise<StagedRuntime> {
  return stageHostRuntime({
    installDir: dirname(process.execPath),
    exePath: process.execPath,
    marker: hostEntry,
    root: runtimeRoot(),
    version: app.getVersion(),
  });
}
