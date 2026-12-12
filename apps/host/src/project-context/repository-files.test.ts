import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  importsOf,
  readRepository,
  repositoryTopOf,
} from './repository-files.ts';

let top: string;
let outside: string;

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'ariadne-repo-files-'));
  outside = mkdtempSync(join(tmpdir(), 'ariadne-outside-'));
  mkdirSync(join(top, '.git'));
  mkdirSync(join(top, 'apps', 'game', 'docs'), { recursive: true });
});

afterEach(() => {
  rmSync(top, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const write = (text: string, ...path: string[]) =>
  writeFileSync(join(top, ...path), text);

const paths = async (...folders: string[]) =>
  (await readRepository(top, folders)).files.map((file) => file.path);

describe('importsOf', () => {
  it('finds @path words outside code, as Claude Code does', () => {
    expect(
      importsOf(
        [
          'See @AGENTS.md and @docs/style.md.',
          'Mail me@example.com, or ping @thomas.',
          '`@not/this.md` in a code span',
          '```',
          '@nor/this.md',
          '```',
          '(@../shared/rules.md)',
        ].join('\n'),
      ),
    ).toEqual(['AGENTS.md', 'docs/style.md']);
  });

  it('keeps a path that only ends a bracket', () => {
    expect(importsOf('Read @docs/a.md)')).toEqual(['docs/a.md']);
  });

  it('stops at twenty imports from one file', () => {
    const many = Array.from({ length: 30 }, (_, i) => `@f${i}.md`).join(' ');
    expect(importsOf(many)).toHaveLength(20);
  });
});

describe('readRepository', () => {
  it('reads CLAUDE.md then AGENTS.md from the top down to the folder', async () => {
    write('Top claude', 'CLAUDE.md');
    write('Top agents', 'AGENTS.md');
    write('Game agents', 'apps', 'game', 'AGENTS.md');
    expect(await paths(join(top, 'apps', 'game'))).toEqual([
      'CLAUDE.md',
      'AGENTS.md',
      'apps/game/AGENTS.md',
    ]);
    expect(repositoryTopOf(join(top, 'apps', 'game'))).toBe(top);
  });

  it('sends a file another one imports only once, right after it', async () => {
    write('@AGENTS.md', 'CLAUDE.md');
    write('Rules, and @apps/game/docs/style.md', 'AGENTS.md');
    write('Style', 'apps', 'game', 'docs', 'style.md');
    expect(await paths(top)).toEqual([
      'CLAUDE.md',
      'AGENTS.md',
      'apps/game/docs/style.md',
    ]);
  });

  it('never follows an import out of the repository', async () => {
    writeFileSync(join(outside, 'secret.md'), 'Secret');
    symlinkSync(join(outside, 'secret.md'), join(top, 'linked.md'));
    write(
      `@${join(outside, 'secret.md')} @../x.md @~/.ssh/id @linked.md`,
      'AGENTS.md',
    );
    const read = await readRepository(top, [top]);
    expect(read.files.map((file) => file.path)).toEqual(['AGENTS.md']);
  });

  it('follows imports at most five deep', async () => {
    for (let i = 0; i < 8; i += 1) write(`@f${i + 1}.md`, `f${i}.md`);
    write('@f0.md', 'AGENTS.md');
    expect(await paths(top)).toEqual([
      'AGENTS.md',
      'f0.md',
      'f1.md',
      'f2.md',
      'f3.md',
      'f4.md',
    ]);
  });

  it('cuts a file past 64 KB and skips one that is not text', async () => {
    write('a'.repeat(70 * 1024), 'AGENTS.md');
    write('bin\0ary', 'CLAUDE.md');
    const read = await readRepository(top, [top]);
    expect(read.files).toHaveLength(1);
    expect(read.files[0]).toMatchObject({ path: 'AGENTS.md', cut: true });
    expect(read.files[0]?.text).toHaveLength(64 * 1024);
  });

  it('reads only the folder itself when it is in no repository', async () => {
    rmSync(join(top, '.git'), { recursive: true });
    write('Top', 'AGENTS.md');
    write('Game', 'apps', 'game', 'AGENTS.md');
    const game = join(top, 'apps', 'game');
    const read = await readRepository(repositoryTopOf(game), [game]);
    expect(read).toMatchObject({ root: game, name: 'game' });
    expect(read.files.map((file) => file.path)).toEqual(['AGENTS.md']);
  });
});
