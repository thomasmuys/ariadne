import { spawn } from 'node:child_process';
import type { Env } from '../ai/sign-in-folder.ts';
import { gitEnv } from '../git.ts';
import { killTree } from '../process-tree.ts';
import { lineSplitter } from './progress.ts';

/** How a long Git command ended. */
interface GitEnded {
  /** The exit code; null when it was stopped or could not start. */
  code: number | null;
  /** The end of what it printed, for the reason it failed. */
  output: string;
}

/** A long Git command working now. */
export interface GitProcess {
  ended: Promise<GitEnded>;
  /** Stops it and every process it started (`git-remote-https`, `ssh`). */
  stop(): void;
}

/** Most of a command's output kept for its error. */
const KEPT_OUTPUT_CHARS = 8_000;

export interface GitProcessOptions {
  /** The `git` program to run. */
  program: string;
  cwd: string;
  /** Set over `gitEnv`: the identity's Git and GitHub, and the clone's own. */
  overlay: Env;
  /** Each line it prints, `\r`-redrawn progress lines one by one. */
  onLine: (line: string) => void;
}

/**
 * Runs a Git command that may take minutes (`clone`, `lfs pull`) and passes
 * on each line it prints. Its input is closed, and on macOS and Linux it
 * has a session of its own, so nothing it starts can ask on a terminal.
 */
export function startGit(
  args: readonly string[],
  { program, cwd, overlay, onLine }: GitProcessOptions,
): GitProcess {
  const unix = process.platform !== 'win32';
  const child = spawn(program, args, {
    cwd,
    env: gitEnv(overlay),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: unix,
  });
  let output = '';
  const lines = lineSplitter((line) => {
    output = `${output}\n${line}`.slice(-KEPT_OUTPUT_CHARS);
    onLine(line);
  });
  // Decoded per stream, so a character split across two chunks stays whole.
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  const take = (text: string) => lines.push(text);
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const ended = new Promise<GitEnded>((resolve) => {
    let done = false;
    const end = (code: number | null) => {
      if (done) return;
      done = true;
      lines.end();
      resolve({ code, output });
    };
    child.on('error', (error) => {
      output = `${output}\n${error.message}`;
      end(null);
    });
    child.on('close', (code) => end(code));
  });
  return {
    ended,
    stop: () => killTree(child.pid, unix, () => child.kill('SIGKILL')),
  };
}
