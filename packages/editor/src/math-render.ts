import { MAX_MATH_LENGTH } from '@ariadne/contracts';
import katex from 'katex';

/*
 * Draws TeX with KaTeX into an element. KaTeX builds its nodes and sets
 * their styles through the DOM, so the app's policy against inline styles
 * does not stop it. Equations come from agents and pastes too: they are
 * drawn only up to a length, with macro expansion and sizes capped, and
 * nothing that loads or links (`trust: false`).
 */

/** How many macro expansions one equation may make (KaTeX's default 1000). */
const MAX_EXPAND = 500;
/** Largest size, in ems, a box may ask for. */
const MAX_SIZE = 40;

/** What drawing an equation came to. */
export type MathDrawing =
  { kind: 'drawn' } | { kind: 'empty' } | { kind: 'error'; message: string };

/**
 * Draws `latex` into `target`, replacing what it held. An empty equation
 * says so; one KaTeX can't read shows nothing and returns the reason.
 */
export function drawMath(
  target: HTMLElement,
  latex: string,
  display: boolean,
): MathDrawing {
  target.replaceChildren();
  if (!latex.trim()) return { kind: 'empty' };
  if (latex.length > MAX_MATH_LENGTH) {
    return {
      kind: 'error',
      message: `Too long to draw: an equation holds up to ${MAX_MATH_LENGTH.toLocaleString('en')} characters.`,
    };
  }
  try {
    katex.render(latex, target, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxExpand: MAX_EXPAND,
      maxSize: MAX_SIZE,
      output: 'htmlAndMathml',
    });
    return { kind: 'drawn' };
  } catch (error) {
    target.replaceChildren();
    return { kind: 'error', message: mathError(error) };
  }
}

/** KaTeX's reason, without its "KaTeX parse error:" prefix. */
export function mathError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const message = raw.replace(/^KaTeX parse error:\s*/, '').trim();
  return message || 'This equation could not be drawn.';
}
