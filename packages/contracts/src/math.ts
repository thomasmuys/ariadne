/*
 * Math and diagrams in pages. An equation is a node of its own, a block
 * (`$$…$$` in Markdown) or a part of a line (`$…$`), holding its TeX in
 * `latex`; KaTeX draws it. A diagram is a code block set to Mermaid, so its
 * Markdown is a ```mermaid fence. Agents and pastes can write either, so
 * both are drawn only up to a size.
 */

/** The editor node, and the Yjs element a page stores it as. */
export const MATH_BLOCK_NODE = 'mathBlock';
export const MATH_INLINE_NODE = 'mathInline';

/** A code block's language that draws it as a diagram. */
export const DIAGRAM_LANGUAGE = 'mermaid';

/** Longest TeX drawn; a longer equation shows a message and its source. */
export const MAX_MATH_LENGTH = 4000;

/** Longest diagram source drawn; a longer one shows a message and its source. */
export const MAX_DIAGRAM_LENGTH = 20_000;
