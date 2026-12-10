import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CodeLinks, githubUrlOf, mentionsKey } from './code-links.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { TaskStore } from './tasks.ts';

describe('mentionsKey', () => {
  it('finds a key only as a whole handle', () => {
    expect(mentionsKey('Fix the map (T-1)', 'T-1')).toBe(true);
    expect(mentionsKey('T-1: start', 'T-1')).toBe(true);
    expect(mentionsKey('[T-1]', 'T-1')).toBe(true);
    expect(mentionsKey('Fix T-10', 'T-1')).toBe(false);
    expect(mentionsKey('ST-1 elsewhere', 'T-1')).toBe(false);
  });
});

describe('githubUrlOf', () => {
  it('reads SSH and HTTPS remotes on GitHub and nothing else', () => {
    const web = 'https://github.com/owner/game';
    expect(githubUrlOf('git@github.com:owner/game.git')).toBe(web);
    expect(githubUrlOf('https://github.com/owner/game.git\n')).toBe(web);
    expect(githubUrlOf('https://github.com/owner/game')).toBe(web);
    expect(githubUrlOf('https://token@github.com/owner/game.git')).toBe(web);
    expect(githubUrlOf('ssh://git@github.com/owner/game.git')).toBe(web);
    expect(githubUrlOf('git@gitlab.com:owner/game.git')).toBeUndefined();
    expect(githubUrlOf('https://github.com.evil.example/o/g')).toBeUndefined();
    expect(githubUrlOf('/srv/git/game.git')).toBeUndefined();
  });
});

describe('CodeLinks', () => {
  let scratch: string;
  let repo: string;
  let plain: string;
  let database: OpenedDatabase;
  let tasks: TaskStore;
  let projects: ProjectStore;
  let links: CodeLinks;
  let path: string | undefined;
  const sha: Record<string, string> = {};

  /** Runs Git in the test repository, with a fixed identity and date. */
  function git(args: string[], date?: string): string {
    return execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Thomas',
        GIT_AUTHOR_EMAIL: 'thomas@example.com',
        GIT_COMMITTER_NAME: 'Thomas',
        GIT_COMMITTER_EMAIL: 'thomas@example.com',
        ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
      },
    }).trim();
  }

  function commit(message: string, date: string): string {
    git(['commit', '--allow-empty', '-q', '-m', message], date);
    return git(['rev-parse', 'HEAD']);
  }

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'ariadne-code-links-'));
    repo = join(scratch, 'game');
    plain = join(scratch, 'notes');
    mkdirSync(join(repo, 'art'), { recursive: true });
    mkdirSync(plain);
    git(['init', '-q', '-b', 'main']);
    git(['remote', 'add', 'origin', 'git@github.com:owner/game.git']);
    sha['map'] = commit('Add the map for T-1', '2026-12-01T10:00:00Z');
    sha['crash'] = commit('Fix a crash in T-10', '2026-12-02T10:00:00Z');
    commit('ST-1 is not ours', '2026-12-03T10:00:00Z');
    git(['checkout', '-q', '-b', 'work']);
    sha['body'] = commit(
      'Tidy the level loader\n\nRefs T-1.',
      '2026-12-04T10:00:00Z',
    );
    git(['checkout', '-q', 'main']);

    // A stand-in `gh` that answers a pull request search.
    const bin = join(scratch, 'bin');
    mkdirSync(bin);
    const gh = join(bin, 'gh');
    const answer = JSON.stringify([
      {
        number: 7,
        title: 'T-1: the map',
        url: 'https://github.com/owner/game/pull/7',
        state: 'MERGED',
      },
      {
        number: 9,
        title: 'Start T-10',
        url: 'https://github.com/owner/game/pull/9',
        state: 'OPEN',
      },
      {
        number: 8,
        title: 'More T-1 work',
        url: 'https://github.com/owner/game/pull/8',
        state: 'OPEN',
      },
    ]);
    writeFileSync(gh, `#!/bin/sh\ncat <<'EOF'\n${answer}\nEOF\n`);
    chmodSync(gh, 0o755);
    path = process.env['PATH'];
    process.env['PATH'] = `${bin}${delimiter}${path ?? ''}`;

    database = openDatabase(':memory:');
    const pages = new PageStore(database.db);
    tasks = new TaskStore(database.db);
    projects = new ProjectStore(database.db, pages, tasks);
    links = new CodeLinks({ tasks, projects });
  });

  afterAll(() => {
    process.env['PATH'] = path;
    database.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('lists the commits on any branch that mention a task, newest first', async () => {
    // Two folders in one repository count once.
    const game = projects.create('Game', undefined, [repo, join(repo, 'art')]);
    const t1 = tasks.create('Map', 'todo', undefined, { projectId: game.id });
    expect(t1.key).toBe('T-1');
    const found = await links.forTask(t1.id, 'commits');
    expect(found).toEqual([
      {
        kind: 'commit',
        sha: sha['body'],
        title: 'Tidy the level loader',
        author: 'Thomas',
        at: '2026-12-04T10:00:00.000Z',
        url: `https://github.com/owner/game/commit/${sha['body']}`,
        repository: basename(repo),
      },
      expect.objectContaining({
        sha: sha['map'],
        title: 'Add the map for T-1',
      }),
    ]);
  });

  // The stand-in `gh` is a shell script, which Windows cannot run.
  it.skipIf(process.platform === 'win32')(
    'lists the pull requests whose title mentions the task',
    async () => {
      const game = projects.list().find((p) => p.name === 'Game')!;
      const t1 = tasks.list().find((t) => t.key === 'T-1')!;
      expect(game).toBeDefined();
      expect(await links.forTask(t1.id, 'pullRequests')).toEqual([
        {
          kind: 'pullRequest',
          number: 8,
          title: 'More T-1 work',
          url: 'https://github.com/owner/game/pull/8',
          state: 'open',
        },
        {
          kind: 'pullRequest',
          number: 7,
          title: 'T-1: the map',
          url: 'https://github.com/owner/game/pull/7',
          state: 'merged',
        },
      ]);
    },
  );

  it('looks in every project when the task has none, and skips plain folders', async () => {
    projects.create('Notes', undefined, [plain]);
    const loose = tasks.create('Not in a project', 'todo');
    expect(loose.key).toBe('T-2');
    expect(await links.forTask(loose.id, 'commits')).toEqual([]);
    // T-3 to T-10, so the tenth task gets the key a commit mentions.
    let tenth = loose;
    while (tenth.key !== 'T-10') tenth = tasks.create('Filler', 'todo');
    const commits = await links.forTask(tenth.id, 'commits');
    expect(commits.map((c) => c.kind === 'commit' && c.sha)).toEqual([
      sha['crash'],
    ]);
  });

  it('shows nothing for a project whose folders hold no repository', async () => {
    const notes = projects.list().find((p) => p.name === 'Notes')!;
    const task = tasks.create('Write', 'todo', undefined, {
      projectId: notes.id,
    });
    expect(await links.forTask(task.id, 'commits')).toEqual([]);
    expect(await links.forTask(task.id, 'pullRequests')).toEqual([]);
  });
});
