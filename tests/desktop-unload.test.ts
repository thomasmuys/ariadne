import { beforeEach, expect, it, vi } from 'vitest';
import { createDesktopWindow } from '../src/desktop/index.ts';

const fakes = vi.hoisted(() => {
  const listeners = new Map<
    string,
    (event: { preventDefault(): void }) => void
  >();
  return {
    listeners,
    showMessageBoxSync: vi.fn<() => number>(),
    on: vi.fn(
      (name: string, listener: (event: { preventDefault(): void }) => void) => {
        listeners.set(name, listener);
      },
    ),
  };
});

vi.mock('electron', () => ({
  app: { getPath: () => '/synthetic-profile' },
  BrowserWindow: class {
    webContents = {
      on: fakes.on,
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
    };
    removeMenu = vi.fn();
    on = vi.fn();
    once = vi.fn();
  },
  dialog: { showMessageBoxSync: fakes.showMessageBoxSync },
  ipcMain: { handle: vi.fn() },
  protocol: {},
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      on: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() },
      protocol: { handle: vi.fn() },
    }),
  },
}));
vi.mock('../src/desktop/assets.ts', () => ({
  readApplicationAssets: () => Promise.resolve(new Map()),
  respondWithAsset: vi.fn(),
}));

beforeEach(() => {
  fakes.listeners.clear();
  vi.clearAllMocks();
});

it.each([0, -1, 2])(
  'preserves a renderer-blocked unload for non-discard response %i',
  async (choice) => {
    fakes.showMessageBoxSync.mockReturnValue(choice);
    const window = await createDesktopWindow('/synthetic-distribution');
    const event = { preventDefault: vi.fn() };
    const listener = fakes.listeners.get('will-prevent-unload');
    expect(listener).toBeDefined();
    listener?.(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(fakes.showMessageBoxSync).toHaveBeenCalledWith(
      window,
      expect.objectContaining({
        buttons: ['Keep editing', 'Discard session'],
        defaultId: 0,
        cancelId: 0,
        detail:
          'Leaving will discard local edits and recoverable local copies. Keep editing to preserve them in this session.',
      }),
    );
  },
);

it('allows only the explicitly confirmed pending unload and prompts again on a later attempt', async () => {
  fakes.showMessageBoxSync.mockReturnValueOnce(1).mockReturnValueOnce(0);
  await createDesktopWindow('/synthetic-distribution');
  const listener = fakes.listeners.get('will-prevent-unload');
  const confirmed = { preventDefault: vi.fn() };
  listener?.(confirmed);
  expect(confirmed.preventDefault).toHaveBeenCalledOnce();
  const later = { preventDefault: vi.fn() };
  listener?.(later);
  expect(later.preventDefault).not.toHaveBeenCalled();
  expect(fakes.showMessageBoxSync).toHaveBeenCalledTimes(2);
});
