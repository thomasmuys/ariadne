import { MATH_BLOCK_NODE, MATH_INLINE_NODE } from '@ariadne/contracts';
import * as Y from 'yjs';

/*
 * Equations in Markdown, as GitHub and most Markdown readers with math
 * write them: `$$` alone on the lines before and after a block's TeX (or
 * `$$E = mc^2$$` on one line), and `$x^2$` inside a line. Diagrams need
 * nothing here: they are code blocks fenced as ```mermaid.
 */

const latexOf = (node: Y.XmlElement): string => {
  const value = node.getAttribute('latex') as unknown;
  return typeof value === 'string' ? value : '';
};

/** A block equation, with `$$` on the lines around its TeX. */
export function mathBlockMarkdown(node: Y.XmlElement): string {
  const latex = latexOf(node);
  return latex ? `$$\n${latex}\n$$` : '$$\n$$';
}

/**
 * An equation inside a line as `$…$`, on one line, with no space just
 * inside the dollars and any bare dollar in it escaped, so it reads back as
 * the same equation. An empty one leaves nothing.
 */
export function inlineMathMarkdown(node: Y.XmlElement): string {
  const latex = escapeDollars(latexOf(node).replace(/\s+/g, ' ').trim());
  return latex ? `$${latex}$` : '';
}

/** TeX with each bare `$` written `\$`: one would end the equation early. */
function escapeDollars(latex: string): string {
  let out = '';
  for (let at = 0; at < latex.length; at++) {
    const char = latex[at]!;
    if (char === '\\') {
      // An escape and what it escapes go as they are.
      out += latex.slice(at, at + 2);
      at++;
    } else {
      out += char === '$' ? '\\$' : char;
    }
  }
  return out;
}

/** An equation inside a line, from the TeX between its dollars. */
export function inlineMath(latex: string): Y.XmlElement {
  const element = new Y.XmlElement(MATH_INLINE_NODE);
  element.setAttribute('latex', latex);
  return element;
}

const FENCE = '$$';

/** Whether `line` starts a block equation. */
export function opensMath(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed === FENCE ||
    (trimmed.length > 4 &&
      trimmed.startsWith(FENCE) &&
      trimmed.endsWith(FENCE) &&
      // `$$a$$ and $$b$$` is two equations in a line, not one block.
      !trimmed.slice(FENCE.length, -FENCE.length).includes(FENCE))
  );
}

/**
 * The block equation starting at line `i`, and the line after it: either
 * `$$…$$` on one line, or `$$` alone, the TeX, and `$$` alone. Undefined
 * when line `i` starts none, or its closing `$$` never comes.
 */
export function readMathBlock(
  lines: string[],
  i: number,
): { element: Y.XmlElement; next: number } | undefined {
  const first = lines[i]!.trim();
  if (!opensMath(first)) return undefined;
  let latex: string;
  let next: number;
  if (first === FENCE) {
    let end = i + 1;
    while (end < lines.length && lines[end]!.trim() !== FENCE) end++;
    if (end >= lines.length) return undefined;
    latex = lines.slice(i + 1, end).join('\n');
    next = end + 1;
  } else {
    latex = first.slice(FENCE.length, -FENCE.length);
    next = i + 1;
  }
  const element = new Y.XmlElement(MATH_BLOCK_NODE);
  element.setAttribute('latex', latex.trim());
  return { element, next };
}
