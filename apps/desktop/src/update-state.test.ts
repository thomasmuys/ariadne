import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLabel,
  isAccessError,
  isNewerVersion,
  isOlderVersion,
  UpdateController,
  type UpdateState,
} from './update-state.ts';

class FakeUpdater extends EventEmitter {
  check = vi.fn<
    () => Promise<{
      isUpdateAvailable: boolean;
      updateInfo: { version: string };
    } | null>
  >(async () => ({
    isUpdateAvailable: true,
    updateInfo: { version: '0.1.92' },
  }));
  download = vi.fn<() => Promise<unknown>>(async () => []);
  quitAndInstall = vi.fn<(silent?: boolean, runAfter?: boolean) => void>();
  checkForUpdates() {
    return this.check();
  }
  downloadUpdate() {
    return this.download();
  }
}

function setup({
  prepared = true,
  token = false,
  installer = true,
}: { prepared?: boolean; token?: boolean; installer?: boolean } = {}) {
  const updater = new FakeUpdater();
  const prepareInstall = vi.fn(async () => prepared);
  const restart = vi.fn();
  const startTrial = vi.fn<(version: string) => Promise<void>>(
    async () => undefined,
  );
  const cancelTrial = vi.fn();
  const controller = new UpdateController({
    updater,
    current: '0.1.89',
    hasToken: () => token,
    installerReady: () => installer,
    prepareInstall,
    restart,
    startTrial,
    cancelTrial,
    installTimeoutMs: 50,
  });
  const states: UpdateState['status'][] = [];
  controller.onState((state) => states.push(state.status));
  return {
    updater,
    controller,
    prepareInstall,
    restart,
    startTrial,
    cancelTrial,
    states,
  };
}

function httpError(status: number): Error {
  return Object.assign(new Error(`HttpError: ${status} Not Found`), {
    statusCode: status,
  });
}

const noUpdate = {
  isUpdateAvailable: false,
  updateInfo: { version: '0.1.89' },
};

function update(version: string) {
  return { isUpdateAvailable: true, updateInfo: { version } };
}

afterEach(() => vi.useRealTimers());

describe('UpdateController', () => {
  it('offers a newer build', async () => {
    const { controller, states } = setup();
    await controller.check();
    expect(states).toEqual(['checking', 'available']);
    expect(controller.state).toMatchObject({ version: '0.1.92' });
  });

  it('says when the app is up to date', async () => {
    const { controller, updater } = setup();
    updater.check.mockResolvedValue({
      isUpdateAvailable: false,
      updateInfo: { version: '0.1.89' },
    });
    await controller.check();
    expect(controller.state).toEqual({
      current: '0.1.89',
      status: 'idle',
      checked: true,
    });
  });

  it('downloads, saves, stops and installs on one click', async () => {
    const { controller, updater, prepareInstall, states } = setup();
    await controller.check();
    const done = controller.update();
    updater.emit('download-progress', { percent: 12.7 });
    updater.emit('download-progress', { percent: 12.9 });
    updater.emit('download-progress', { percent: 50 });
    await done;
    expect(states).toEqual([
      'checking',
      'available',
      'downloading',
      'downloading',
      'downloading',
      'installing',
    ]);
    expect(prepareInstall).toHaveBeenCalledOnce();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(prepareInstall.mock.invocationCallOrder[0]).toBeLessThan(
      updater.quitAndInstall.mock.invocationCallOrder[0]!,
    );
  });

  it('keeps the download when the user keeps the app open', async () => {
    const { controller, updater } = setup({ prepared: false });
    await controller.check();
    await controller.update();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(controller.state).toMatchObject({
      status: 'ready',
      version: '0.1.92',
    });
    // A later click installs without downloading again.
    await controller.update();
    expect(updater.download).toHaveBeenCalledOnce();
  });

  it('restarts the app when the installer never takes over', async () => {
    const { controller, restart } = setup();
    await controller.check();
    await controller.update();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
    expect(controller.state.status).toBe('error');
  });

  it('starts a trial of the new build right before installing', async () => {
    const { controller, updater, prepareInstall, startTrial } = setup();
    await controller.check();
    await controller.update();
    expect(startTrial).toHaveBeenCalledWith('0.1.92');
    expect(prepareInstall.mock.invocationCallOrder[0]!).toBeLessThan(
      startTrial.mock.invocationCallOrder[0]!,
    );
    expect(startTrial.mock.invocationCallOrder[0]!).toBeLessThan(
      updater.quitAndInstall.mock.invocationCallOrder[0]!,
    );
  });

  it('installs without a way back when the trial cannot start', async () => {
    const { controller, updater, startTrial } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    startTrial.mockRejectedValueOnce(new Error('No installer to go back to'));
    await controller.check();
    await controller.update();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('starts no trial when the user keeps the app open', async () => {
    const { controller, startTrial } = setup({ prepared: false });
    await controller.check();
    await controller.update();
    expect(startTrial).not.toHaveBeenCalled();
  });

  it('calls the trial off when the installer never takes over', async () => {
    const { controller, cancelTrial, restart } = setup();
    await controller.check();
    await controller.update();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
    expect(cancelTrial).toHaveBeenCalledOnce();
  });

  it('restarts at once when the installer fails to start', async () => {
    const { controller, updater, restart } = setup();
    updater.quitAndInstall.mockImplementation(() => {
      updater.emit('error', new Error('spawn EPERM'));
    });
    await controller.check();
    await controller.update();
    expect(restart).toHaveBeenCalledOnce();
    // The timer is gone too: no second restart.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(restart).toHaveBeenCalledOnce();
  });

  it('stops nothing when the download is missing', async () => {
    const { controller, prepareInstall, updater } = setup({
      installer: false,
    });
    await controller.check();
    await controller.update();
    expect(prepareInstall).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(controller.state.status).toBe('available');
  });

  it('drops an answer from before the token changed', async () => {
    const { controller, updater } = setup({ token: true });
    let answer!: (error: Error) => void;
    updater.check.mockReturnValueOnce(
      new Promise((_resolve, reject) => (answer = reject)),
    );
    const old = controller.check({ quiet: true });
    const fresh = controller.feedChanged();
    answer(httpError(404));
    await Promise.all([old, fresh]);
    expect(controller.state.status).toBe('available');
    // The updater would hand the old request to the new check: ask again.
    expect(updater.check).toHaveBeenCalledTimes(2);
  });

  it("names the feed's latest build while none is downloaded", async () => {
    const { controller, updater } = setup();
    updater.check.mockResolvedValue(update('0.1.128'));
    await controller.check({ quiet: true });
    // 128 was withdrawn: Update now would fetch 126, so say so.
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check({ quiet: true });
    expect(controller.state).toMatchObject({ version: '0.1.126' });
  });

  it('does not take a failed background check for a failed install', async () => {
    const { controller, updater, prepareInstall, restart } = setup();
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check();
    // The user kept the app open once: the build waits, downloaded.
    prepareInstall.mockResolvedValueOnce(false);
    await controller.update();
    expect(controller.state.status).toBe('ready');
    let fail!: () => void;
    updater.check.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = () => {
          // As electron-updater: the event first, then the rejection.
          const error = new Error('getaddrinfo ENOTFOUND');
          updater.emit('error', error);
          reject(error);
        };
      }),
    );
    const background = controller.check({ quiet: true });
    const installing = controller.update();
    // The check fails once the host has stopped, right before the installer.
    await new Promise((resolve) => setTimeout(resolve));
    fail();
    await Promise.all([background, installing]);
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    expect(controller.state.status).toBe('installing');
    expect(restart).not.toHaveBeenCalled();
    // The installer's own failure is still caught.
    updater.emit('error', new Error('spawn failed'));
    expect(restart).toHaveBeenCalledOnce();
  });

  it('treats a release gone before the download as an error, not a token', async () => {
    const { controller, updater } = setup();
    updater.download.mockRejectedValue(httpError(404));
    await controller.check();
    await controller.update();
    expect(controller.state.status).toBe('error');
  });

  it('reports a failed download without installing', async () => {
    const { controller, updater } = setup();
    updater.download.mockRejectedValue(new Error('socket hang up'));
    await controller.check();
    await controller.update();
    expect(controller.state.status).toBe('error');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('asks for a token when the private feed is not found', async () => {
    const { controller, updater } = setup();
    updater.check.mockRejectedValue(httpError(404));
    await controller.check({ quiet: true });
    expect(controller.state).toEqual({
      current: '0.1.89',
      status: 'needs-token',
      refused: false,
    });
  });

  it('says a stored token was refused', async () => {
    const { controller, updater } = setup({ token: true });
    updater.check.mockRejectedValue(
      new Error('Unable to find latest version on GitHub: HttpError: 401'),
    );
    await controller.check();
    expect(controller.state).toMatchObject({ refused: true });
  });

  it('keeps quiet about a failed background check', async () => {
    const { controller, updater, states } = setup();
    updater.check.mockResolvedValue(noUpdate);
    await controller.check();
    updater.check.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    await controller.check({ quiet: true });
    expect(controller.state).toMatchObject({ status: 'idle', checked: true });
    await controller.check();
    expect(controller.state.status).toBe('error');
    expect(states).toEqual(['checking', 'idle', 'checking', 'error']);
  });

  it('checks in the background without redrawing the line', async () => {
    const { controller, updater, states } = setup();
    updater.check.mockResolvedValue(noUpdate);
    await controller.check({ quiet: true });
    await controller.check({ quiet: true });
    expect(updater.check).toHaveBeenCalledTimes(2);
    // No "Checking…" flash, and no change when the answer is the same.
    expect(states).toEqual(['idle']);
  });

  it('offers a newer build that appears while one is available', async () => {
    const { controller, updater, states } = setup();
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check({ quiet: true });
    updater.check.mockResolvedValue(update('0.1.128'));
    await controller.check({ quiet: true });
    expect(controller.state).toEqual({
      current: '0.1.89',
      status: 'available',
      version: '0.1.128',
    });
    expect(states).toEqual(['available', 'available']);
    await controller.update();
    expect(updater.download).toHaveBeenCalledOnce();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(controller.state).toMatchObject({ version: '0.1.128' });
  });

  it('offers a newer build in place of one already downloaded', async () => {
    const { controller, updater } = setup({ prepared: false });
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check({ quiet: true });
    await controller.update();
    expect(controller.state).toMatchObject({
      status: 'ready',
      version: '0.1.126',
    });
    updater.check.mockResolvedValue(update('0.1.128'));
    await controller.check({ quiet: true });
    expect(controller.state).toMatchObject({
      status: 'available',
      version: '0.1.128',
    });
    // Update now downloads the newer build rather than installing the old one.
    await controller.update();
    expect(updater.download).toHaveBeenCalledTimes(2);
  });

  it('keeps the downloaded build when the feed has nothing newer', async () => {
    const { controller, updater, states } = setup({ prepared: false });
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check();
    await controller.update();
    states.length = 0;
    await controller.check({ quiet: true });
    updater.check.mockResolvedValue(update('0.1.120'));
    await controller.check({ quiet: true });
    updater.check.mockResolvedValue(noUpdate);
    await controller.check({ quiet: true });
    updater.check.mockRejectedValue(httpError(401));
    await controller.check({ quiet: true });
    expect(states).toEqual([]);
    expect(controller.state).toMatchObject({
      status: 'ready',
      version: '0.1.126',
    });
  });

  it('drops a newer build found once the download started', async () => {
    const { controller, updater } = setup();
    updater.check.mockResolvedValue(update('0.1.126'));
    await controller.check();
    let answer!: (value: Awaited<ReturnType<typeof updater.check>>) => void;
    updater.check.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const background = controller.check({ quiet: true });
    let finish!: () => void;
    updater.download.mockReturnValue(
      new Promise((r) => (finish = () => r([]))),
    );
    const updating = controller.update();
    answer(update('0.1.128'));
    await background;
    expect(controller.state).toMatchObject({
      status: 'downloading',
      version: '0.1.126',
    });
    finish();
    await updating;
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('shares one request between a background check and a click', async () => {
    const { controller, updater, states } = setup();
    let answer!: (value: Awaited<ReturnType<typeof updater.check>>) => void;
    updater.check.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const background = controller.check({ quiet: true });
    const click = controller.check();
    answer(update('0.1.128'));
    await Promise.all([background, click]);
    expect(updater.check).toHaveBeenCalledOnce();
    expect(states).toEqual(['checking', 'available']);
  });

  it('checks on focus at most once in a while', async () => {
    let now = 0;
    const updater = new FakeUpdater();
    updater.check.mockResolvedValue(noUpdate);
    const controller = new UpdateController({
      updater,
      current: '0.1.89',
      hasToken: () => false,
      installerReady: () => true,
      prepareInstall: async () => true,
      restart: () => undefined,
      now: () => now,
    });
    await controller.checkIfDue(1000);
    now = 999;
    await controller.checkIfDue(1000);
    expect(updater.check).toHaveBeenCalledOnce();
    // Any check counts, the timer's and the user's too.
    now = 1500;
    await controller.check();
    now = 2000;
    await controller.checkIfDue(1000);
    expect(updater.check).toHaveBeenCalledTimes(2);
    now = 2500;
    await controller.checkIfDue(1000);
    expect(updater.check).toHaveBeenCalledTimes(3);
  });

  it('does not check again while downloading', async () => {
    const { controller, updater } = setup();
    await controller.check();
    let finish!: () => void;
    updater.download.mockReturnValue(
      new Promise((r) => (finish = () => r([]))),
    );
    const done = controller.update();
    await controller.check();
    expect(updater.check).toHaveBeenCalledOnce();
    finish();
    await done;
  });

  it('survives an error event with no other listener', () => {
    const { updater } = setup();
    expect(() => updater.emit('error', new Error('boom'))).not.toThrow();
  });
});

describe('isAccessError', () => {
  it('treats missing update files as something else', () => {
    const error = Object.assign(new Error('Cannot find latest.yml: 404'), {
      code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
    });
    expect(isAccessError(error, { during: 'check' })).toBe(false);
    expect(isAccessError(httpError(403), { during: 'check' })).toBe(true);
    expect(
      isAccessError(new Error('HttpError: 403 API rate limit exceeded'), {
        during: 'check',
      }),
    ).toBe(false);
    expect(isAccessError(httpError(404), { during: 'download' })).toBe(false);
    expect(isAccessError(new Error('ECONNRESET'), { during: 'check' })).toBe(
      false,
    );
  });
});

describe('buildLabel', () => {
  it('names CI builds by number', () => {
    expect(buildLabel('0.1.92')).toBe('build 92');
    expect(buildLabel('1.2.3')).toBe('version 1.2.3');
  });
});

describe('isOlderVersion', () => {
  it('compares release builds and ignores dev hosts', () => {
    expect(isOlderVersion('0.1.89', '0.1.92')).toBe(true);
    expect(isOlderVersion('0.1.92', '0.1.92')).toBe(false);
    expect(isOlderVersion('0.1.100', '0.1.92')).toBe(false);
    expect(isOlderVersion('0.0.0', '0.1.92')).toBe(false);
    expect(isOlderVersion('next', '0.1.92')).toBe(false);
  });
});

describe('isNewerVersion', () => {
  it('replaces an offered build only with a newer one', () => {
    expect(isNewerVersion('0.1.128', '0.1.126')).toBe(true);
    expect(isNewerVersion('0.1.126', '0.1.126')).toBe(false);
    expect(isNewerVersion('0.1.120', '0.1.126')).toBe(false);
    expect(isNewerVersion('1.0.0-beta', '0.1.126')).toBe(true);
  });
});
