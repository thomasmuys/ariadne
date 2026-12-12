import { app, net } from 'electron';
import type { AppWindows } from './app-windows.ts';
import type { HostClient, HostConnectionState } from './host-client.ts';
import type { HostLauncher } from './host-launcher.ts';
import { watchdogRuntime } from './host-start.ts';
import {
  cachedReleaseChangelog,
  fetchReleaseChangelog,
} from './release-changelog.ts';
import {
  GET_UPDATE_STATE_CHANNEL,
  RELEASE_CHANGELOG_CHANNEL,
  UPDATE_ACTION_CHANNEL,
  UPDATE_STATE_CHANNEL,
} from './update-channels.ts';
import type { Notifier } from './notices/shown.ts';
import { OPEN_SETTINGS_CHANNEL } from './background/channels.ts';
import type { TrialGuard } from './update-rollback.ts';
import {
  buildLabel,
  isOlderVersion,
  type UpdateState,
} from './update-state.ts';
import { FEED, startUpdates, type Updates } from './updates.ts';

interface AppUpdatesOptions {
  windows: AppWindows;
  client: HostClient;
  launcher: HostLauncher;
  /** No window shows: an update comes back in the tray. */
  inTray: () => boolean;
  /** Says when this start went back to the build before a failed update. */
  notifier: Notifier;
}

/** What the rest of the app reads of the update flow (the tray). */
export interface AppUpdates {
  /** Quitting is not failing: an update's trial goes on at the next start. */
  pauseTrial(): void;
  /** The update state, once the flow has started; undefined where none runs. */
  state(): UpdateState | undefined;
  onState(listener: () => void): void;
  /** Starts the offered update: downloads if needed, installs, restarts. */
  update(): Promise<void>;
}

/**
 * Updates: found and offered here, installed on the user's click. Also
 * judges a build that an update just installed, and shows when an older host
 * is still finishing agent work.
 */
export function setUpUpdates(options: AppUpdatesOptions): AppUpdates {
  const { windows, client } = options;
  const listeners = new Set<() => void>();
  let updates: Updates | undefined;
  /** The host's build while it is older than the app's: it is finishing agent work. */
  let finishingOn: string | undefined;
  const state = () =>
    updates && {
      ...updates.controller.state,
      ...(finishingOn ? { finishingOn } : {}),
      ...(updates.rolledBack ? { rolledBack: updates.rolledBack } : {}),
    };
  const sendState = () => {
    const current = state();
    if (current) windows.send(UPDATE_STATE_CHANNEL, current);
    for (const listener of listeners) listener();
  };

  const ready = app.whenReady().then(async () => {
    try {
      updates = await startUpdates({
        prepareInstall: () => prepareInstall(options),
        watchdog: watchdogRuntime,
        onBadStart: (reason) => onBadStart(options, reason),
        inTray: options.inTray,
        hostProblem: () =>
          client.state.status === 'reconnecting'
            ? client.state.reason
            : undefined,
      });
    } catch (error) {
      console.warn('[main] updates are not available', error);
    }
    if (!updates) return;
    if (updates.trial) judgeTrial(updates.trial, windows, client);
    if (updates.rolledBack && updates.justRolledBack)
      tellRolledBack(options.notifier, updates.rolledBack);
    sendState();
    finishingOn = hostBehind(client.state);
    updates.controller.onState(sendState);
    client.onState((connection) => {
      const behind = hostBehind(connection);
      if (behind === finishingOn) return;
      finishingOn = behind;
      sendState();
    });
  });

  windows.handle(GET_UPDATE_STATE_CHANNEL, async () => {
    await ready;
    return state();
  });
  windows.handle(UPDATE_ACTION_CHANNEL, async (_event, action) => {
    await ready;
    if (!updates) return;
    if (action === 'check') await updates.controller.check();
    else if (action === 'update') await updates.controller.update();
  });
  const releaseChangelog = cachedReleaseChangelog((version) =>
    fetchReleaseChangelog({
      version,
      owner: FEED.owner,
      repo: FEED.repo,
      fetch: (url, init) => net.fetch(url, init),
    }),
  );
  windows.handle(RELEASE_CHANGELOG_CHANNEL, (_event, version) =>
    releaseChangelog(version),
  );

  return {
    pauseTrial: () => updates?.trial?.pause(),
    state,
    onState: (listener) => listeners.add(listener),
    update: async () => {
      await ready;
      await updates?.controller.update();
    },
  };
}

/**
 * A notification that this start went back to the build before, as
 * Settings › Updates says: started in the tray, the user would not know.
 * A click opens Settings › Updates.
 */
function tellRolledBack(
  notifier: Notifier,
  rolledBack: { version: string; reason: string },
): void {
  notifier.notify(
    'update-rolled-back',
    {
      title: 'Ariadne went back to the build you had',
      body: `${capitalize(buildLabel(rolledBack.version))} did not start (${rolledBack.reason}). Click to see Updates.`,
    },
    { channel: OPEN_SETTINGS_CHANNEL, id: 'about' },
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * This build was just installed by an update: it is good once its window
 * loads and a host answers. A host still on the build before is finishing
 * agent work; the trial waits for this build's own host.
 */
function judgeTrial(
  trial: TrialGuard,
  windows: AppWindows,
  client: HostClient,
): void {
  const apply = () => {
    const first = windows.firstWindow;
    if (first.failed) trial.fail(first.failed);
    else if (first.loaded) trial.windowReady();
  };
  windows.setFirstWindowListener(apply);
  apply();
  const host = (state: HostConnectionState) =>
    state.status !== 'connected'
      ? 'none'
      : isOlderVersion(state.health.hostVersion, app.getVersion())
        ? 'older'
        : 'own';
  trial.host(host(client.state));
  client.onState((state) => trial.host(host(state)));
}

function hostBehind(state: HostConnectionState): string | undefined {
  return state.status === 'connected' &&
    isOlderVersion(state.health.hostVersion, app.getVersion())
    ? state.health.hostVersion
    : undefined;
}

/**
 * This build failed to start after an update, and the watchdog is putting
 * the last good one back. Stop our host, so the build that comes back
 * starts its own, and quit before the installer has to stop us.
 */
function onBadStart(
  { windows, client, launcher }: AppUpdatesOptions,
  reason: string,
): void {
  console.error(`[main] this build failed to start: ${reason}`);
  windows.allowClose();
  client.stop();
  void launcher
    .stop()
    .catch(() => undefined)
    .finally(() => app.exit(1));
}

/**
 * Saves every window, then hands the host over so it finishes agent runs
 * and stops on its own. A host that runs from the install folder is stopped
 * instead, so the installer replaces nothing in use.
 */
async function prepareInstall({
  windows,
  client,
  launcher,
}: AppUpdatesOptions): Promise<boolean> {
  if (!(await windows.saveAll())) return false;
  client.stop();
  const handedOver = await launcher.handOver().catch(() => false);
  if (!handedOver) await launcher.stop().catch(() => undefined);
  return true;
}
