/** Most blocks one piece of Markdown may turn into. */
const MAX_BLOCKS = 2000;

/** Markdown an agent sent that cannot be stored, in words for the agent. */
export class MarkdownError extends Error {}

/** Blocks made so far, at every level, list items and table cells included. */
export interface Budget {
  blocks: number;
}

/** Counts one more block, and refuses the Markdown once there are too many. */
export function count(budget: Budget): void {
  budget.blocks++;
  if (budget.blocks > MAX_BLOCKS) {
    throw new MarkdownError(
      `That is more than ${MAX_BLOCKS} blocks, counting list items and quoted lines; send less at a time.`,
    );
  }
}
