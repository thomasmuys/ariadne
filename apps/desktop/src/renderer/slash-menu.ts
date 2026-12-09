import {
  matchSlashCommands,
  type SlashCommand,
  type SuggestMenu,
  type SuggestQuery,
} from '@ariadne/editor';
import { createChoiceMenu } from './suggest-menu.ts';

export interface SlashMenuOptions {
  root: HTMLElement;
  /** The commands the open editor offers. */
  commands: () => readonly SlashCommand[];
  /** Turns the line where `/query` was typed into the chosen block. */
  choose: (command: SlashCommand, query: SuggestQuery) => void;
}

/** The list of blocks that opens under `/` in the editor. */
export function createSlashMenu(
  options: SlashMenuOptions,
): SuggestMenu & { hide(): void } {
  return createChoiceMenu<SlashCommand>({
    root: options.root,
    label: 'Insert a block',
    choices: (query) => matchSlashCommands(options.commands(), query),
    row: (command) => ({ text: command.title, hint: command.hint }),
    // `/` then Enter is a new line, unless an arrow key picked a block.
    needsQueryOrArrow: true,
    // Nothing matches (a path like /usr): the list gets out of the way.
    choose: options.choose,
  });
}
