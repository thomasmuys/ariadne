import { describe, expect, it } from 'vitest';
import { cloneProblem } from './problems.ts';
import { lineSplitter, readProgress } from './progress.ts';

describe('readProgress', () => {
  it('reads each of Git’s steps as a phase, with its share and speed', () => {
    expect(readProgress('remote: Counting objects:  45% (45/100)')).toEqual({
      phase: 'counting',
      percent: 45,
      detail: '',
    });
    expect(
      readProgress('Receiving objects:  37% (370/1000), 1.20 MiB | 2.00 MiB/s'),
    ).toEqual({
      phase: 'receiving',
      percent: 37,
      detail: '1.20 MiB, 2.00 MiB/s',
    });
    expect(
      readProgress(
        'Receiving objects: 100% (1000/1000), 3.10 MiB | 2.00 MiB/s, done.',
      ),
    ).toEqual({
      phase: 'receiving',
      percent: 100,
      detail: '3.10 MiB, 2.00 MiB/s',
    });
    expect(readProgress('Resolving deltas:  50% (5/10)')?.phase).toBe(
      'resolving',
    );
    expect(readProgress('Updating files:  30% (3/10)')?.phase).toBe('checkout');
    expect(
      readProgress('Downloading LFS objects:  50% (1/2), 1.0 MB | 512 KB/s'),
    ).toEqual({ phase: 'lfs', percent: 50, detail: '1.0 MB, 512 KB/s' });
    expect(readProgress('remote: Enumerating objects: 12, done.')).toEqual({
      phase: 'counting',
      percent: null,
      detail: '',
    });
  });

  it('ignores other lines, and a server’s long text costs no more than its start', () => {
    expect(readProgress("Cloning into 'game'...")).toBeUndefined();
    expect(readProgress('remote: hello')).toBeUndefined();
    const long = readProgress(`Receiving objects: 999% ${'x'.repeat(100_000)}`);
    expect(long).toEqual({ phase: 'receiving', percent: null, detail: '' });
  });
});

describe('lineSplitter', () => {
  it('splits on \\r as Git redraws its line, and keeps a line still being written', () => {
    const lines: string[] = [];
    const split = lineSplitter((line) => lines.push(line));
    split.push('Receiving objects:  1% (1/100)\rReceiving obj');
    split.push('ects:  2% (2/100)\r\n');
    split.push('done');
    expect(lines).toEqual([
      'Receiving objects:  1% (1/100)',
      'Receiving objects:  2% (2/100)',
    ]);
    split.end();
    expect(lines.at(-1)).toBe('done');
  });
});

describe('cloneProblem', () => {
  const context = {
    name: 'game',
    host: 'github.com',
    folder: '/home/me/Code/game',
    identityName: 'Work',
  };

  it('names each kind of failure with its fix', () => {
    const kinds = [
      [
        'fatal: unable to access …: Could not resolve host: github.com',
        'offline',
      ],
      [
        'remote: Repository not found.\nfatal: repository … not found',
        'access',
      ],
      ['git@github.com: Permission denied (publickey).', 'access'],
      ['Host key verification failed.', 'host-key'],
      [
        "fatal: could not create leading directories of '/x': Permission denied",
        'folder',
      ],
      ['fatal: write error: No space left on device', 'disk-full'],
    ] as const;
    for (const [output, kind] of kinds)
      expect(cloneProblem(output, context).kind).toBe(kind);
    expect(cloneProblem('Could not resolve host', context).message).toBe(
      'Can’t reach github.com. Check that this computer is online, then try again.',
    );
  });

  it('keeps Git’s own words for anything else', () => {
    expect(
      cloneProblem(
        'Cloning…\nfatal: the remote end hung up unexpectedly\n',
        context,
      ),
    ).toEqual({
      kind: 'failed',
      message: 'The clone failed: the remote end hung up unexpectedly',
    });
  });
});
