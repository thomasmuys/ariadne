import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import { drawMath } from './math-render.ts';
import { oneUndoStep } from './undo-step.ts';

/** Sent to an equation's element to open its source, as a click does. */
export const MATH_EDIT_EVENT = 'ariadne-math-edit';

interface MathViewOptions {
  editor: Editor;
  node: PMNode;
  getPos: () => number | undefined;
  /** A block equation, or one inside a line. */
  display: boolean;
}

/** Where the cursor goes when the source closes. */
type Leave = 'after' | 'select' | 'stay';

const latexOf = (node: PMNode): string =>
  typeof node.attrs.latex === 'string' ? node.attrs.latex : '';

/**
 * An equation as KaTeX draws it. A click (or Enter on the selected
 * equation) opens its TeX in a field below it; each keystroke is saved and
 * redrawn at once. Enter or Escape closes the field, and an equation left
 * empty goes. A read-only page only shows it.
 */
export function createMathView({
  editor,
  node,
  getPos,
  display,
}: MathViewOptions): NodeView {
  let latex = latexOf(node);
  const dom = document.createElement(display ? 'div' : 'span');
  dom.className = display ? 'math-block' : 'math-inline';
  dom.contentEditable = 'false';
  const shown = document.createElement('span');
  shown.className = 'math-shown';
  const error = document.createElement('span');
  error.className = 'math-error';
  dom.append(shown, error);

  let source: ReturnType<typeof createSource> | undefined;

  function draw(): void {
    const drawing = drawMath(shown, latex, display);
    dom.classList.toggle('is-empty', drawing.kind === 'empty');
    dom.classList.toggle('has-error', drawing.kind === 'error');
    if (drawing.kind === 'empty') {
      shown.textContent = display ? 'Empty equation' : 'Equation';
    }
    // A broken equation keeps its source in sight, with the reason.
    if (drawing.kind === 'error') shown.textContent = latex;
    error.textContent = drawing.kind === 'error' ? drawing.message : '';
    dom.title =
      drawing.kind === 'error'
        ? drawing.message
        : editor.isEditable
          ? 'Click to edit'
          : '';
    source?.showError(drawing.kind === 'error' ? drawing.message : '');
  }

  /** The equation's position, if it is still this kind of node there. */
  function position(): number | undefined {
    const pos = getPos();
    if (typeof pos !== 'number') return undefined;
    return editor.state.doc.nodeAt(pos)?.type === node.type ? pos : undefined;
  }

  function save(value: string): void {
    const pos = position();
    if (pos === undefined || !editor.isEditable) return;
    latex = value;
    draw();
    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'latex', value));
  }

  function open(): void {
    if (source || !editor.isEditable || position() === undefined) return;
    // Typing in the field is its own step for undo, apart from the page's.
    oneUndoStep(editor, () => undefined);
    source = createSource({ display, latex, save, close });
    dom.classList.add('is-editing');
    dom.append(source.element);
    source.keepWithin(editor.view.dom);
    draw();
    source.focus();
  }

  /** Takes the field away, without touching the page. */
  function dismiss(): void {
    source?.element.remove();
    source = undefined;
    dom.classList.remove('is-editing');
  }

  function close(leave: Leave): void {
    if (!source) return;
    dismiss();
    oneUndoStep(editor, () => undefined);
    const pos = position();
    if (pos === undefined) return;
    const { state } = editor;
    const size = state.doc.nodeAt(pos)!.nodeSize;
    const tr = state.tr;
    // An equation left empty goes, and the cursor takes its place.
    if (!latex.trim()) tr.delete(pos, pos + size);
    if (leave === 'stay') {
      if (tr.docChanged) editor.view.dispatch(tr);
      return;
    }
    if (tr.docChanged) {
      tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
    } else if (leave === 'select') {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } else {
      moveAfter(tr, pos + size, display);
    }
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }

  dom.addEventListener('click', (event) => {
    if (source?.element.contains(event.target as Node)) return;
    open();
  });
  dom.addEventListener(MATH_EDIT_EVENT, open);
  draw();

  return {
    dom,
    update(updated) {
      if (updated.type !== node.type) return false;
      node = updated;
      const next = latexOf(updated);
      if (next !== latex) {
        latex = next;
        draw();
        // Another window's change shows, unless the user is typing here.
        source?.offer(next);
      }
      return true;
    },
    stopEvent: (event) => !!source?.element.contains(event.target as Node),
    ignoreMutation: () => true,
    destroy() {
      // Gone while its TeX was being typed (undone, or removed in another
      // window): the cursor goes back to the page, not to the window.
      const typing = !!source?.element.contains(document.activeElement);
      dismiss();
      if (typing && !editor.isDestroyed) editor.view.focus();
    },
  };
}

/**
 * Puts the cursor after an equation: right after one in a line, and on the
 * line below a block, which gets an empty line when none follows.
 */
function moveAfter(tr: Transaction, after: number, display: boolean): void {
  const next = tr.doc.nodeAt(after);
  if (display && !next?.isTextblock) {
    try {
      tr.insert(after, tr.doc.type.schema.nodes.paragraph!.create());
    } catch {
      // Nothing may follow here: the nearest spot will do.
    }
  }
  const spot = display ? after + 1 : after;
  tr.setSelection(
    TextSelection.near(tr.doc.resolve(Math.min(spot, tr.doc.content.size))),
  );
}

interface SourceOptions {
  display: boolean;
  latex: string;
  save: (value: string) => void;
  close: (leave: Leave) => void;
}

/** The field under an equation that edits its TeX. */
function createSource({ display, latex, save, close }: SourceOptions) {
  const element = document.createElement('span');
  element.className = 'math-source menu';
  const field = document.createElement('textarea');
  field.className = 'field';
  field.rows = 1;
  field.spellcheck = false;
  field.value = latex;
  field.placeholder = display ? 'E = mc^2' : 'x^2';
  field.setAttribute('aria-label', 'Equation, in TeX');
  const hint = document.createElement('span');
  hint.className = 'math-source-hint';
  hint.textContent = display
    ? 'Enter to finish, Shift+Enter for a new line'
    : 'Enter to finish';
  const problem = document.createElement('span');
  problem.className = 'math-source-error';
  problem.setAttribute('role', 'status');
  element.append(field, problem, hint);

  field.addEventListener('input', () => save(field.value));
  field.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close('select');
    } else if (event.key === 'Enter' && !(display && event.shiftKey)) {
      event.preventDefault();
      close('after');
    }
  });
  element.addEventListener('focusout', (event) => {
    const to = event.relatedTarget as Node | null;
    // Switching apps keeps it open; clicking elsewhere closes it.
    if (!document.hasFocus() || (to && element.contains(to))) return;
    setTimeout(() => {
      if (document.hasFocus() && !element.contains(document.activeElement)) {
        close('stay');
      }
    });
  });

  return {
    element,
    focus(): void {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    },
    /** Moves it left as far as it sticks out past the right of `page`. */
    keepWithin(page: Element): void {
      const over =
        element.getBoundingClientRect().right -
        page.getBoundingClientRect().right;
      if (over > 0) element.style.marginLeft = `${-over}px`;
    },
    showError(message: string): void {
      problem.textContent = message;
    },
    /** Takes a value changed elsewhere, unless the user is typing here. */
    offer(value: string): void {
      if (document.activeElement !== field) field.value = value;
    },
  };
}
