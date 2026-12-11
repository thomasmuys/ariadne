import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dir, folder } from './runs-test-setup.ts';

/** What the cloud runs tests share: a stand-in `claude` and Git helpers. */

export const SESSION = 'session_01CloudGame';

/**
 * A stand-in for the user's `claude`, like the real one (2.1.345): `auth
 * status --json` answers `auth`; `--cloud=<prompt>` starts a session only
 * in a terminal, shows its link among the screen's control codes and stays
 * open like the interactive program; `-p --cloud <id>` reads a message on
 * its input and answers in JSON. Each call is written to `log`.
 */
export function standIn(
  auth: object,
  {
    screen = `Created cloud session\r\n\x1b[2mView:\x1b[22m https://claude.ai/code/${SESSION}?from=cli\r\n`,
  } = {},
): {
  path: string;
  calls: () => { args: string[]; cwd: string; tty: boolean; input?: string }[];
} {
  const path = join(dir, 'claude');
  const log = join(dir, 'claude-calls.jsonl');
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const note = (extra) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), tty: Boolean(process.stdout.isTTY), ...extra }) + '\\n');
if (args[0] === 'auth') {
  process.stdout.write(${JSON.stringify(JSON.stringify(auth))});
  process.exit(0);
}
if (args[0] === '-p') {
  let input = '';
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    note({ input });
    const id = args[2];
    process.stdout.write(JSON.stringify({ ok: true, session_id: id, url: 'https://claude.ai/code/' + id + '?from=cli&m=0' }));
  });
} else {
  note({});
  if (!process.stdout.isTTY) {
    console.error('Error: --cloud requires an interactive terminal.');
    process.exit(1);
  }
  process.stdout.write(${JSON.stringify(screen)});
  setInterval(() => {}, 1000);
}
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map(
              (line) =>
                JSON.parse(line) as ReturnType<
                  ReturnType<typeof standIn>['calls']
                >[number],
            )
        : [],
  };
}

export const SIGNED_IN = {
  loggedIn: true,
  authMethod: 'claude.ai',
  email: 'ada@example.com',
};

export const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z',
        GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z',
      },
    },
  );

export function commit(message: string): void {
  writeFileSync(join(folder, 'notes.txt'), `${message}\n`);
  git(folder, 'add', '.');
  git(folder, 'commit', '-q', '-m', message);
}

/**
 * Makes the test folder a repository whose `origin` is on GitHub, with
 * pushes going to a bare repository here instead, and returns its path.
 */
export function cloudRepository(): string {
  git(folder, 'init', '-q', '-b', 'main');
  commit('Start');
  git(folder, 'remote', 'add', 'origin', 'https://github.com/ada/game.git');
  // Pushes reach a bare repository here, never GitHub.
  const remote = join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', remote);
  git(
    folder,
    'config',
    'url.' + remote + '.pushInsteadOf',
    'https://github.com/ada/game.git',
  );
  git(folder, 'push', '-q', '--set-upstream', 'origin', 'main');
  return remote;
}

/** The thread the stand-in `codex` starts on Codex Cloud. */
export const THREAD = '019b2c4e-7f1a-7c3d-9e8f-0a1b2c3d4e5f';

/**
 * A stand-in for the user's `codex`, like the real one (0.177): `exec
 * --cloud --json -` and `exec resume --cloud <thread> --json -` read the
 * prompt on their input, print `thread.started` and `turn.started` as
 * JSONL and stay open while the cloud turn works. SIGTERM interrupts the
 * turn, as Ctrl-C does, and is written to the log. `signedOut` exits as
 * Codex does without a ChatGPT sign-in; `holdTurn` never starts the turn. Each call is written to `log`.
 */
export function codexStandIn({ signedOut = false, holdTurn = false } = {}): {
  path: string;
  calls: () => {
    args: string[];
    cwd: string;
    input?: string;
    interrupted?: boolean;
  }[];
} {
  const path = join(dir, 'codex');
  const log = join(dir, 'codex-calls.jsonl');
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const note = (extra) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), ...extra }) + '\\n');
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  note({ input });
  if (${signedOut}) {
    console.error('Error: Sign in with ChatGPT and reopen Codex to use Cloud.\\n\\nStack backtrace:\\n   0: <unknown>');
    process.exit(1);
  }
  const resumed = args[1] === 'resume';
  const thread = resumed ? args[3] : ${JSON.stringify(THREAD)};
  process.on('SIGTERM', () => {
    note({ interrupted: true });
    process.exit(130);
  });
  if (!resumed) console.log(JSON.stringify({ type: 'thread.started', thread_id: thread }));
  if (!${holdTurn}) console.log(JSON.stringify({ type: 'turn.started' }));
  setInterval(() => {}, 1000);
});
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map(
              (line) =>
                JSON.parse(line) as ReturnType<
                  ReturnType<typeof codexStandIn>['calls']
                >[number],
            )
        : [],
  };
}
