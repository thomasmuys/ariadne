/** The blocks prompts put user content in. */
export type PromptBlock =
  | 'page'
  | 'selection'
  | 'before'
  | 'passage'
  | 'after'
  | 'suggestion'
  | 'attachment'
  | 'project-instructions'
  | 'project-memory'
  | 'repository-file';

/**
 * `text` with every closing `tag` broken, so page text cannot end the
 * block it sits in and go on as if it were the prompt.
 */
export const inside = (tag: PromptBlock, text: string) =>
  text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');
