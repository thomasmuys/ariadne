import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cloudRepository,
  commit,
  git,
  SESSION,
  SIGNED_IN,
  standIn,
} from './cloud-test-setup.ts';
import {
  create,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

/** The branch the stand-in cloud session works on, named as Claude Code does. */
const BRANCH = 'claude/higher-jump-Xk3pQ';

describe.skipIf(process.platform === 'win32')('cloud run work back', () => {
  let remote: string;
  let cloud: string;
  let worktrees: string;

  beforeEach(() => {
    remote = cloudRepository();
    projects.update(projectId, { cloudRuns: true });
    worktrees = join(dir, 'worktrees');
    // The cloud session's own clone of the repository on GitHub.
    cloud = join(dir, 'cloud');
    git(dir, 'clone', '-q', remote, cloud);
  });

  /** The cloud session commits and pushes, as Claude Code does on claude.ai. */
  function cloudPush(
    file: string,
    text: string,
    { session = SESSION, branch = BRANCH } = {},
  ): void {
    if (
      git(cloud, 'branch', '--list', branch).trim() === '' &&
      git(cloud, 'ls-remote', 'origin', branch).trim() === ''
    )
      git(cloud, 'checkout', '-q', '-b', branch, 'origin/main');
    else git(cloud, 'checkout', '-q', branch);
    writeFileSync(join(cloud, file), text);
    git(cloud, 'add', '.');
    // Dated now, like a real push: the check looks at recent commits.
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Claude',
        '-c',
        'user.email=noreply@anthropic.com',
        'commit',
        '-q',
        '-m',
        `Change ${file}\n\nClaude-Session: https://claude.ai/code/${session}`,
      ],
      { cwd: cloud, stdio: 'ignore' },
    );
    git(cloud, 'push', '-q', 'origin', branch);
  }

  /** Starts a cloud run, then lets the folder fetch from the bare repository. */
  async function startCloudRun(claudePath: string) {
    const runs = create(
      fakeClaude(() => []),
      { claudePath, worktrees },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Make the jump higher',
      permissionMode: 'acceptEdits',
      where: 'cloud',
    });
    await until(runs, () => runs.get(id).status === 'cloud');
    git(folder, 'remote', 'set-url', 'origin', remote);
    return { runs, id };
  }

  it('brings back work pushed while the app was closed, then keeps it', async () => {
    const claude = standIn(SIGNED_IN);
    const first = await startCloudRun(claude.path);
    const { id } = first;
    await first.runs.checkCloud();
    expect(first.runs.get(id)).toMatchObject({ status: 'cloud', review: null });
    await first.runs.close();

    // The app is closed while the session works and pushes.
    cloudPush('jump.txt', 'higher\n');

    const runs = create(
      fakeClaude(() => []),
      { claudePath: claude.path, worktrees },
    );
    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({
      status: 'done',
      review: 'pending',
      branch: BRANCH,
    });
    const review = await runs.review(id);
    expect(review.files).toEqual([{ path: 'jump.txt', added: 1, removed: 0 }]);
    expect(review.diff).toContain('+higher');
    const notes = runs.read(id).events.map((e) => ('text' in e ? e.text : ''));
    expect(notes).toContain(
      `The cloud session’s work on ${BRANCH} is back for review.`,
    );

    const kept = await runs.accept(id, false);
    expect(kept.review).toBe('accepted');
    expect(existsSync(join(worktrees, id))).toBe(false);
    expect(git(folder, 'log', '-1', '--format=%s', BRANCH).trim()).toBe(
      'Change jump.txt',
    );
  });

  it('leaves branches of other sessions, and the user’s own, alone', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('other.txt', 'other\n', {
      session: 'session_01SomeoneElse',
      branch: 'claude/other-work-Ab12',
    });
    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({ status: 'cloud', branch: null });

    // A commit that only quotes the session's link in its text is not its.
    cloudPush('quote.txt', 'q\n', {
      session: `session_01SomeoneElse\n\nSee https://claude.ai/code/${SESSION}`,
      branch: 'claude/quoting-Cd34',
    });
    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({ status: 'cloud', branch: null });

    // Same session, but the user has a branch of that name here (continued
    // here with claude --teleport): it is left alone.
    git(folder, 'branch', BRANCH, 'main');
    git(folder, 'checkout', '-q', BRANCH);
    commit('Mine');
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({ status: 'cloud', review: null });
    const notes = runs.read(id).events.map((e) => ('text' in e ? e.text : ''));
    expect(notes.at(-1)).toMatch(/is already in the folder/);
    expect(git(folder, 'log', '-1', '--format=%s', BRANCH).trim()).toBe('Mine');
    // Said once, not at every look.
    await runs.checkCloud();
    expect(
      runs
        .read(id)
        .events.filter(
          (e) => 'text' in e && e.text.includes('already in the folder'),
        ),
    ).toHaveLength(1);
  });

  it('sends a reply back to the session, then brings back its next work', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();
    expect(runs.get(id).review).toBe('pending');

    await runs.reply(id, 'Also add a sound');
    await until(runs, () => runs.get(id).status === 'cloud');
    expect(claude.calls().at(-1)).toMatchObject({
      args: ['-p', '--cloud', SESSION, '--output-format', 'json'],
      input: 'Also add a sound',
    });
    // What came back so far can still be kept or discarded meanwhile.
    expect(runs.get(id)).toMatchObject({ status: 'cloud', review: 'pending' });
    // Nothing new on GitHub yet: it stays in the cloud.
    await runs.checkCloud();
    expect(runs.get(id).status).toBe('cloud');

    cloudPush('sound.txt', 'boing\n');
    await runs.checkCloud();
    expect(runs.get(id)).toMatchObject({ status: 'done', review: 'pending' });
    const review = await runs.review(id);
    expect(review.files.map((file) => file.path)).toEqual([
      'jump.txt',
      'sound.txt',
    ]);
  });

  it('discards the copy here and leaves the branch on GitHub', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();

    const discarded = await runs.discard(id);
    expect(discarded.review).toBe('discarded');
    expect(existsSync(join(worktrees, id))).toBe(false);
    expect(git(folder, 'branch', '--list', BRANCH).trim()).toBe('');
    expect(git(remote, 'branch', '--list', BRANCH).trim()).not.toBe('');
    const notes = runs.read(id).events.map((e) => ('text' in e ? e.text : ''));
    expect(notes.at(-1)).toMatch(/still on GitHub/);

    // Discarded work never comes back, whatever the session pushes next.
    cloudPush('sound.txt', 'boing\n');
    await runs.checkCloud();
    expect(runs.get(id).review).toBe('discarded');
    expect(existsSync(join(worktrees, id))).toBe(false);
  });

  it('drops work that came back for a run replied to while Git fetched it', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    // A `git` first on PATH that holds the check's fetch until told to go on.
    const bin = join(dir, 'held-bin');
    const hold = join(dir, 'hold');
    const holding = join(dir, 'holding');
    const release = join(dir, 'release');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh
case " $* " in *" fetch "*)
  if mv ${JSON.stringify(hold)} ${JSON.stringify(holding)} 2>/dev/null; then
    while [ ! -e ${JSON.stringify(release)} ]; do sleep 0.02; done
  fi;;
esac
exec ${JSON.stringify(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())} "$@"
`,
    );
    chmodSync(join(bin, 'git'), 0o755);
    writeFileSync(hold, '');
    vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);

    const checking = runs.checkCloud();
    await vi.waitFor(() => expect(existsSync(holding)).toBe(true));
    // The reply goes out and the run waits on the cloud again, on newer work.
    await runs.reply(id, 'Wait, use a spring instead');
    await until(runs, () => runs.get(id).status === 'cloud');
    writeFileSync(release, '');
    await checking;

    expect(runs.get(id)).toMatchObject({ status: 'cloud', review: null });
    expect(existsSync(join(worktrees, id))).toBe(false);
  });

  it('keeps the run in the cloud whichever ends first, a check or a reply', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    // The check starts, and a reply goes out before it is done.
    const checking = runs.checkCloud();
    await runs.reply(id, 'Wait, use a spring instead');
    await checking;
    await until(runs, () => runs.get(id).status === 'cloud');
    // Whichever finished first, the run is back in the cloud.
    expect(runs.get(id).status).toBe('cloud');
  });

  it('discards work that came back while the run is sent back to the session', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();
    await runs.reply(id, 'Also add a sound');
    await until(runs, () => runs.get(id).status === 'cloud');

    const discarded = await runs.discard(id);
    expect(discarded).toMatchObject({ status: 'done', review: 'discarded' });
    expect(git(folder, 'branch', '--list', BRANCH).trim()).toBe('');
  });

  it('keeps a branch checked out in the folder on Discard', async () => {
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();
    // The user continues the session here, as claude --teleport does.
    git(join(worktrees, id), 'checkout', '-q', '--detach');
    git(folder, 'checkout', '-q', BRANCH);

    const discarded = await runs.discard(id);
    expect(discarded.review).toBe('discarded');
    expect(git(folder, 'branch', '--show-current').trim()).toBe(BRANCH);
    const notes = runs.read(id).events.map((e) => ('text' in e ? e.text : ''));
    expect(notes.at(-1)).toMatch(/checked out in the folder/);
  });

  it('compares with GitHub’s copy when the folder was behind it', async () => {
    // Someone else pushed to main; the folder has not pulled it.
    git(cloud, 'checkout', '-q', 'main');
    writeFileSync(join(cloud, 'theirs.txt'), 'theirs\n');
    git(cloud, 'add', '.');
    git(cloud, 'commit', '-q', '-m', 'Theirs');
    git(cloud, 'push', '-q', 'origin', 'main');
    git(folder, 'fetch', '-q', remote, 'main:refs/remotes/origin/main');
    const claude = standIn(SIGNED_IN);
    const { runs, id } = await startCloudRun(claude.path);
    cloudPush('jump.txt', 'higher\n');
    await runs.checkCloud();

    const review = await runs.review(id);
    expect(review.files.map((file) => file.path)).toEqual(['jump.txt']);
  });
});
