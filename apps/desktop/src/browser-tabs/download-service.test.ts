import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DownloadService,
  MAX_LISTED,
  PROGRESS_INTERVAL_MS,
  type DownloadItemLike,
  type DownloadServiceOptions,
} from './download-service.ts';
import type { DownloadsState } from './downloads.ts';

const FOLDER = join('/home', 'me', 'Downloads');

class FakeItem extends EventEmitter implements DownloadItemLike {
  received = 0;
  paused = false;
  resumable = true;
  savePath = '';
  cancelled = false;
  resumed = false;

  readonly filename: string;
  readonly total: number;

  constructor(filename: string, total = 1000) {
    super();
    this.filename = filename;
    this.total = total;
  }

  getFilename = () => this.filename;
  getReceivedBytes = () => this.received;
  getTotalBytes = () => this.total;
  isPaused = () => this.paused;
  canResume = () => this.resumable;
  resume = () => {
    this.resumed = true;
  };
  setSavePath = (path: string) => {
    this.savePath = path;
  };
  cancel = () => {
    this.cancelled = true;
  };

  progress(
    received: number,
    state: 'progressing' | 'interrupted' = 'progressing',
  ) {
    this.received = received;
    this.emit('updated', {}, state);
  }

  finish(state: 'completed' | 'cancelled' | 'interrupted') {
    this.emit('done', {}, state);
  }
}

function setUp(change: Partial<DownloadServiceOptions> = {}) {
  const files = new Set<string>();
  const sent: DownloadsState[] = [];
  let next = 0;
  const prepareFolder = vi.fn();
  const openPath = vi.fn(() => Promise.resolve(''));
  const showItemInFolder = vi.fn();
  const written = new Map<string, Uint8Array>();
  const writeFile = vi.fn((path: string, data: Uint8Array) => {
    files.add(path);
    written.set(path, data);
    return Promise.resolve();
  });
  const options: DownloadServiceOptions = {
    folder: () => ({ folder: FOLDER, defaultFolder: true }),
    chooseFolder: () => Promise.resolve(true),
    resetFolder: () => undefined,
    prepareFolder,
    exists: (path) => files.has(path),
    openPath,
    showItemInFolder,
    writeFile,
    broadcast: (state) => sent.push(state),
    newId: () => `d-${(next += 1)}`,
    ...change,
  };
  const service = new DownloadService(options);
  return {
    service,
    mocks: { prepareFolder, openPath, showItemInFolder, writeFile },
    written,
    files,
    sent,
    last: () => sent.at(-1)!,
    start(name: string, total?: number) {
      const item = new FakeItem(name, total);
      service.start(item);
      return item;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('DownloadService', () => {
  it('saves to the folder under a name that replaces nothing', () => {
    const t = setUp();
    t.files.add(join(FOLDER, 'report.pdf'));
    const first = t.start('report.pdf');
    const second = t.start('report.pdf');
    expect(first.savePath).toBe(join(FOLDER, 'report (1).pdf'));
    // The first is still coming in, so its name is taken too.
    expect(second.savePath).toBe(join(FOLDER, 'report (2).pdf'));
    expect(t.last().downloads.map((d) => d.name)).toEqual([
      'report (2).pdf',
      'report (1).pdf',
    ]);
    expect(t.mocks.prepareFolder).toHaveBeenCalledWith(FOLDER);
  });

  it('sends progress a few times a second, and the end at once', () => {
    vi.useFakeTimers();
    const t = setUp();
    const item = t.start('a.zip');
    const before = t.sent.length;
    item.progress(100);
    item.progress(200);
    expect(t.sent).toHaveLength(before);
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    expect(t.sent).toHaveLength(before + 1);
    expect(t.last().downloads[0]).toMatchObject({
      status: 'progressing',
      received: 200,
      total: 1000,
    });
    item.progress(1000);
    item.finish('completed');
    expect(t.last().downloads[0]).toMatchObject({
      status: 'done',
      received: 1000,
    });
    // The pending progress was sent with the end; nothing comes after.
    const count = t.sent.length;
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    expect(t.sent).toHaveLength(count);
  });

  it('versions every state it sends', () => {
    const t = setUp();
    t.start('a');
    t.start('b');
    const versions = t.sent.map((state) => state.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('records a download it could not save', () => {
    const t = setUp({
      prepareFolder: () => {
        throw new Error('EACCES');
      },
    });
    const item = t.start('a.pdf');
    expect(item.cancelled).toBe(true);
    expect(item.savePath).toBe('');
    expect(t.last().downloads[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('Settings > Browser') as string,
    });
  });

  it('says why a download stopped, or that it was cancelled', () => {
    const t = setUp();
    const stopped = t.start('a');
    stopped.finish('interrupted');
    const cancelled = t.start('b');
    cancelled.finish('cancelled');
    expect(t.last().downloads.map((d) => d.status)).toEqual([
      'cancelled',
      'failed',
    ]);
    expect(t.last().downloads[1]!.error).toMatch(/stopped/);
  });

  it('pauses, resumes and cancels', async () => {
    const t = setUp();
    const item = t.start('a');
    item.paused = true;
    item.progress(10);
    t.service.dispose();
    expect(t.service.state().downloads[0]!.status).toBe('paused');
    await t.service.act({ type: 'resume', id: 'd-1' });
    expect(item.resumed).toBe(true);
    await t.service.act({ type: 'cancel', id: 'd-1' });
    expect(item.cancelled).toBe(true);
  });

  it('says when a download cannot resume', async () => {
    const t = setUp();
    const item = t.start('a.zip');
    item.paused = true;
    item.resumable = false;
    item.progress(10, 'interrupted');
    await expect(t.service.act({ type: 'resume', id: 'd-1' })).rejects.toThrow(
      /can't resume/,
    );
    expect(item.resumed).toBe(false);
    t.service.dispose();
  });

  it('opens one folder picker at a time', async () => {
    let finish: (chosen: boolean) => void = () => undefined;
    const chooseFolder = vi.fn(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    const t = setUp({ chooseFolder });
    const first = t.service.act({ type: 'choose-folder' });
    await t.service.act({ type: 'choose-folder' });
    expect(chooseFolder).toHaveBeenCalledTimes(1);
    finish(false);
    await first;
    const again = t.service.act({ type: 'choose-folder' });
    expect(chooseFolder).toHaveBeenCalledTimes(2);
    finish(false);
    await again;
  });

  it('opens a finished file and shows it in its folder', async () => {
    const t = setUp();
    const item = t.start('a.pdf');
    await expect(t.service.act({ type: 'open', id: 'd-1' })).rejects.toThrow(
      /finished/,
    );
    item.finish('completed');
    const path = join(FOLDER, 'a.pdf');
    await expect(t.service.act({ type: 'open', id: 'd-1' })).rejects.toThrow(
      /moved or deleted/,
    );
    t.files.add(path);
    await t.service.act({ type: 'open', id: 'd-1' });
    expect(t.mocks.openPath).toHaveBeenCalledWith(path);
    await t.service.act({ type: 'show', id: 'd-1' });
    expect(t.mocks.showItemInFolder).toHaveBeenCalledWith(path);
  });

  it('only shows programs in their folder, never runs them', async () => {
    const t = setUp();
    t.start('setup.exe').finish('completed');
    t.files.add(join(FOLDER, 'setup.exe'));
    expect(t.last().downloads[0]!.canOpen).toBe(false);
    await t.service.act({ type: 'open', id: 'd-1' });
    expect(t.mocks.openPath).not.toHaveBeenCalled();
    expect(t.mocks.showItemInFolder).toHaveBeenCalled();
  });

  it('reports what the system could not open', async () => {
    const t = setUp({ openPath: () => Promise.resolve('No app') });
    t.start('a.xyz').finish('completed');
    t.files.add(join(FOLDER, 'a.xyz'));
    await expect(t.service.act({ type: 'open', id: 'd-1' })).rejects.toThrow(
      'Could not open a.xyz: No app',
    );
  });

  it('removes and clears finished downloads but keeps those on their way', async () => {
    const t = setUp();
    t.start('a').finish('completed');
    t.start('b').finish('cancelled');
    const going = t.start('c');
    await t.service.act({ type: 'remove', id: 'd-1' });
    expect(t.last().downloads.map((d) => d.name)).toEqual(['c', 'b']);
    await t.service.act({ type: 'clear' });
    expect(t.last().downloads.map((d) => d.name)).toEqual(['c']);
    // Removing one on its way cancels it.
    await t.service.act({ type: 'remove', id: 'd-3' });
    expect(going.cancelled).toBe(true);
    expect(t.last().downloads).toEqual([]);
    await expect(t.service.act({ type: 'open', id: 'd-3' })).rejects.toThrow(
      /no longer in the list/,
    );
  });

  it(`keeps at most ${MAX_LISTED}, dropping the oldest finished`, () => {
    const t = setUp();
    const first = t.start('first');
    for (let at = 0; at < MAX_LISTED + 5; at += 1) {
      t.start(`f${at}`).finish('completed');
    }
    const names = t.last().downloads.map((d) => d.name);
    expect(names).toHaveLength(MAX_LISTED);
    // Still on its way, so kept although it is the oldest.
    expect(names.at(-1)).toBe('first');
    expect(names).not.toContain('f0');
    first.finish('completed');
  });

  it('changes the folder and sends it', async () => {
    let folder = FOLDER;
    const t = setUp({
      folder: () => ({ folder, defaultFolder: folder === FOLDER }),
      chooseFolder: () => {
        folder = '/mnt/nas';
        return Promise.resolve(true);
      },
      resetFolder: () => {
        folder = FOLDER;
      },
    });
    await t.service.act({ type: 'choose-folder' });
    expect(t.last()).toMatchObject({
      folder: '/mnt/nas',
      defaultFolder: false,
    });
    expect(t.start('a').savePath).toBe(join('/mnt/nas', 'a'));
    await t.service.act({ type: 'default-folder' });
    expect(t.last()).toMatchObject({ folder: FOLDER, defaultFolder: true });
  });

  it('sends nothing when choosing a folder is cancelled', async () => {
    const t = setUp({ chooseFolder: () => Promise.resolve(false) });
    await t.service.act({ type: 'choose-folder' });
    expect(t.sent).toEqual([]);
  });

  describe('save', () => {
    /** A file being made, finished by hand. */
    function making() {
      let finish!: (data: Uint8Array) => void;
      let fail!: (error: Error) => void;
      const made = new Promise<Uint8Array>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      return { make: () => made, finish, fail };
    }

    it('lists a file while it is made, then writes it under a free name', async () => {
      const t = setUp();
      t.files.add(join(FOLDER, 'Page.pdf'));
      const file = making();
      const saving = t.service.save('Page.pdf', file.make);
      expect(t.last().downloads[0]).toMatchObject({
        name: 'Page (1).pdf',
        status: 'progressing',
        canOpen: true,
      });
      file.finish(new Uint8Array([1, 2, 3]));
      await saving;
      const path = join(FOLDER, 'Page (1).pdf');
      expect(t.written.get(path)).toEqual(new Uint8Array([1, 2, 3]));
      expect(t.last().downloads[0]).toMatchObject({
        status: 'done',
        received: 3,
        total: 3,
      });
      await t.service.act({ type: 'open', id: t.last().downloads[0]!.id });
      expect(t.mocks.openPath).toHaveBeenCalledWith(path);
    });

    it('keeps a name taken while another file is made', async () => {
      const t = setUp();
      const first = making();
      const second = making();
      const saving = [
        t.service.save('a.pdf', first.make),
        t.service.save('a.pdf', second.make),
      ];
      expect(t.last().downloads.map((d) => d.name)).toEqual([
        'a (1).pdf',
        'a.pdf',
      ]);
      first.finish(new Uint8Array(1));
      second.finish(new Uint8Array(2));
      await Promise.all(saving);
      expect([...t.written.keys()]).toEqual([
        join(FOLDER, 'a.pdf'),
        join(FOLDER, 'a (1).pdf'),
      ]);
    });

    it('writes nothing once cancelled or removed', async () => {
      const t = setUp();
      const cancelled = making();
      const removed = making();
      const saving = [
        t.service.save('a.pdf', cancelled.make),
        t.service.save('b.pdf', removed.make),
      ];
      const [b, a] = t.last().downloads;
      await t.service.act({ type: 'cancel', id: a!.id });
      await t.service.act({ type: 'remove', id: b!.id });
      cancelled.finish(new Uint8Array(1));
      removed.finish(new Uint8Array(1));
      await Promise.all(saving);
      expect(t.mocks.writeFile).not.toHaveBeenCalled();
      expect(t.last().downloads).toEqual([
        expect.objectContaining({ name: 'a.pdf', status: 'cancelled' }),
      ]);
    });

    it('lets a file being written finish: Cancel comes too late', async () => {
      let written!: () => void;
      const t = setUp({
        writeFile: () => new Promise<void>((resolve) => (written = resolve)),
      });
      const saving = t.service.save('a.pdf', () =>
        Promise.resolve(new Uint8Array(2)),
      );
      await vi.waitFor(() => expect(written).toBeTypeOf('function'));
      await t.service.act({ type: 'cancel', id: t.last().downloads[0]!.id });
      expect(t.last().downloads[0]).toMatchObject({ status: 'progressing' });
      written();
      await saving;
      expect(t.last().downloads[0]).toMatchObject({ status: 'done' });
    });

    it('says when the file could not be made or written', async () => {
      const t = setUp({
        writeFile: () => Promise.reject(new Error('disk full')),
      });
      const unmade = making();
      const saving = [
        t.service.save('a.pdf', unmade.make),
        t.service.save('b.pdf', () => Promise.resolve(new Uint8Array(1))),
      ];
      unmade.fail(new Error('The page took too long.'));
      await Promise.all(saving);
      expect(t.last().downloads).toEqual([
        expect.objectContaining({
          name: 'b.pdf',
          status: 'failed',
          error: 'Could not save b.pdf.',
        }),
        expect.objectContaining({
          name: 'a.pdf',
          status: 'failed',
          error: 'Could not save a.pdf. The page took too long.',
        }),
      ]);
    });

    it('fails at once when the folder cannot be made', async () => {
      const t = setUp({
        prepareFolder: () => {
          throw new Error('denied');
        },
      });
      const make = vi.fn(() => Promise.resolve(new Uint8Array(1)));
      await t.service.save('a.pdf', make);
      expect(make).not.toHaveBeenCalled();
      expect(t.last().downloads[0]).toMatchObject({ status: 'failed' });
    });
  });
});
