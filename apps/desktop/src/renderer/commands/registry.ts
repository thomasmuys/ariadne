import type { WindowKey } from '../../browser-tabs/shortcuts.ts';

/** A command key a command can take: Ctrl (Cmd on macOS) plus this key. */
export type CommandKey = Exclude<WindowKey, '\\'>;

/** Something the window can do from the Ctrl+K palette, and maybe a key. */
export interface Command {
  /** Stable and unique, such as `tasks.new`. */
  id: string;
  /** What the palette shows, starting with a verb: "New task". */
  title: string;
  /** Other words that find it, such as `create` for New task. */
  keywords?: readonly string[];
  /** Ctrl (Cmd on macOS) plus this key runs it too. */
  key?: CommandKey;
  /** Whether it can run now (most need the host); left out, always. */
  enabled?(): boolean;
  run(): void;
}

/** Commands that follow the data, such as one per project. */
export type CommandSource = () => readonly Command[];

/**
 * The window's commands. Each view adds its own; the palette lists them, and
 * later the shortcut sheet.
 */
export interface CommandRegistry {
  /** Adds fixed commands, and listens for their keys. */
  add(...commands: Command[]): void;
  /** Adds commands that are asked for again each time they are listed. */
  addSource(source: CommandSource): void;
  /** The commands that can run now, in the order they were added. */
  list(): Command[];
  /** Runs command `id` if it can run now; says whether it ran. */
  run(id: string): boolean;
}

const canRun = (command: Command) => command.enabled?.() ?? true;

/**
 * Makes the window's registry. `bindKey` listens for a command key, such as
 * `onCommandKey`; a command's key runs it only while it is enabled.
 */
export function createCommandRegistry(
  bindKey: (key: CommandKey, run: () => void) => void,
): CommandRegistry {
  const sources: CommandSource[] = [];
  const fixed: Command[] = [];

  const all = () => [...fixed, ...sources.flatMap((source) => source())];

  return {
    add(...commands) {
      for (const command of commands) {
        // A second command on an id or key would make one of them unreachable.
        if (fixed.some((other) => other.id === command.id)) {
          throw new Error(`Command ${command.id} is already registered.`);
        }
        const { key } = command;
        if (key && fixed.some((other) => other.key === key)) {
          throw new Error(`The key ${key} already runs a command.`);
        }
        fixed.push(command);
        if (key) {
          bindKey(key, () => {
            if (canRun(command)) command.run();
          });
        }
      }
    },
    addSource(source) {
      sources.push(source);
    },
    list: () => all().filter(canRun),
    run(id) {
      const command = all().find((candidate) => candidate.id === id);
      if (!command || !canRun(command)) return false;
      command.run();
      return true;
    },
  };
}

/** How good a match is: the title starts with the text, or words do. */
export type CommandMatch = 'title' | 'words';

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u);

/**
 * How `command` matches `query`: `title` when its title starts with what was
 * typed, `words` when every typed word starts a word of its title or
 * keywords, undefined when it does not match. Empty text matches every
 * command.
 */
export function matchCommand(
  query: string,
  command: Command,
): CommandMatch | undefined {
  const typed = wordsOf(query).filter(Boolean);
  const title = wordsOf(command.title).filter(Boolean);
  if (typed.length === 0) return 'title';
  if (title.join(' ').startsWith(typed.join(' '))) return 'title';
  const words = [...title, ...(command.keywords ?? []).flatMap(wordsOf)];
  return typed.every((word) => words.some((w) => w.startsWith(word)))
    ? 'words'
    : undefined;
}

/** How a command key reads on this platform: `Ctrl D`, or `⌘D` on macOS. */
export function keyLabel(key: CommandKey, mac: boolean): string {
  return mac ? `⌘${key.toUpperCase()}` : `Ctrl ${key.toUpperCase()}`;
}
