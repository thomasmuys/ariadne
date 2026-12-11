/**
 * A program started in a terminal of its own (a pseudo-terminal), for the
 * rare program that refuses to work without one: Claude Code starts a new
 * cloud session only in an interactive terminal (`claude --cloud`, 2.1.345).
 */

/** A program running in a terminal of its own. */
export interface TerminalProcess {
  /** What it writes to the terminal, as it comes. */
  onData(listener: (data: string) => void): void;
  /** Once it has exited, with its exit code. */
  onExit(listener: (code: number) => void): void;
  /** Ends it now. */
  kill(): void;
}

export interface TerminalStart {
  cwd: string;
  env: Record<string, string | undefined>;
}

/** Starts `program` in a terminal. Tests pass in their own. */
export type OpenTerminal = (
  program: string,
  args: readonly string[],
  start: TerminalStart,
) => Promise<TerminalProcess>;

/**
 * Wide enough that a session's link never wraps onto a second line, which
 * would cut it in two in what the program prints.
 */
const COLUMNS = 400;
const ROWS = 50;

/** A terminal from `node-pty`, loaded on first use: most hosts never need one. */
export const openTerminal: OpenTerminal = async (program, args, start) => {
  const pty = await import('node-pty');
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(start.env))
    if (value !== undefined) env[key] = value;
  const child = pty.spawn(program, [...args], {
    name: 'xterm-256color',
    cols: COLUMNS,
    rows: ROWS,
    cwd: start.cwd,
    env,
  });
  return {
    onData: (listener) => {
      child.onData(listener);
    },
    onExit: (listener) => {
      child.onExit(({ exitCode }) => listener(exitCode));
    },
    kill: () => {
      try {
        child.kill();
      } catch {
        // Already gone: nothing is left to end.
      }
    },
  };
};
