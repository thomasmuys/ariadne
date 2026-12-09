import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLabel,
  isAccessError,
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
    const { controller, updater } = setup();
    await controller.check();
    updater.check.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    await controller.check({ quiet: true });
    expect(controller.state.status).toBe('available');
    await controller.check();
    expect(controller.state.status).toBe('error');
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
