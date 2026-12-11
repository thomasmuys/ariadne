import { DIAGRAM_LANGUAGE, MAX_DIAGRAM_LENGTH } from '@ariadne/contracts';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';

/**
 * What drawing a diagram came to: the picture (with the title the source
 * gave it, if any), or why there is none.
 */
export type DiagramDrawing =
  { svg: string; title?: string } | { error: string };

/** Draws a diagram's source; the app hands it in (Mermaid). */
export type RenderDiagram = (source: string) => Promise<DiagramDrawing>;

/** What the preview shows now. */
export type DiagramState = 'waiting' | 'drawn' | 'empty' | 'error';

/** How long typing must pause before the diagram is drawn again. */
const PAUSE_MS = 300;

const DARK = '(prefers-color-scheme: dark)';

/**
 * The picture under a code block set to Mermaid. It draws the source after
 * a pause in typing, keeps the last good picture while a newer one is on its
 * way, and shows the reason when the source can't be drawn. It draws again
 * when the theme turns light or dark, since the colours are in the picture.
 */
export function createDiagramPreview(options: {
  render: RenderDiagram;
  /** Called when what the preview shows changes. */
  changed: (state: DiagramState) => void;
}) {
  const element = document.createElement('div');
  element.className = 'code-diagram';
  element.contentEditable = 'false';
  const picture = document.createElement('img');
  picture.alt = 'Diagram';
  picture.draggable = false;
  picture.hidden = true;
  const message = document.createElement('p');
  message.className = 'code-diagram-message';
  message.setAttribute('role', 'status');
  element.append(picture, message);

  let source: string | undefined;
  let state: DiagramState = 'waiting';
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The newest drawing asked for; older answers are dropped. */
  let asked: object | undefined;
  let url = '';
  let destroyed = false;

  function set(next: DiagramState, text: string): void {
    message.textContent = text;
    message.classList.toggle('is-error', next === 'error');
    if (next !== state) {
      state = next;
      options.changed(next);
    }
  }

  function showPicture(svg: string, title: string | undefined): void {
    const next = URL.createObjectURL(
      new Blob([svg], { type: 'image/svg+xml' }),
    );
    picture.alt = title ? `Diagram: ${title}` : 'Diagram';
    if (url) URL.revokeObjectURL(url);
    url = next;
    picture.src = next;
    picture.hidden = false;
  }

  async function draw(): Promise<void> {
    timer = undefined;
    const shown = source ?? '';
    if (!shown.trim()) {
      picture.hidden = true;
      set(
        'empty',
        'Write the diagram in Mermaid, for example: flowchart LR; A --> B',
      );
      return;
    }
    if (shown.length > MAX_DIAGRAM_LENGTH) {
      picture.hidden = true;
      set(
        'error',
        `Too long to draw: a diagram holds up to ${MAX_DIAGRAM_LENGTH.toLocaleString('en')} characters.`,
      );
      return;
    }
    const ask = {};
    asked = ask;
    // The first picture takes a moment: Mermaid loads on first use.
    if (picture.hidden) set(state, 'Drawing the diagram…');
    const drawing = await options
      .render(shown)
      .catch((error: unknown) => ({ error: String(error) }));
    if (destroyed || asked !== ask) return;
    if ('svg' in drawing) {
      showPicture(drawing.svg, drawing.title);
      set('drawn', '');
    } else {
      // The last good picture goes: it no longer matches the source.
      picture.hidden = true;
      set('error', drawing.error);
    }
  }

  function later(wait: number): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void draw(), wait);
  }

  const scheme =
    typeof matchMedia === 'function' ? matchMedia(DARK) : undefined;
  const redraw = () => later(0);
  scheme?.addEventListener('change', redraw);

  return {
    element,
    /** Shows `next`: at once the first time, after a pause in typing after. */
    show(next: string): void {
      if (next === source) return;
      const first = source === undefined;
      source = next;
      later(first ? 0 : PAUSE_MS);
    },
    destroy(): void {
      destroyed = true;
      if (timer !== undefined) clearTimeout(timer);
      scheme?.removeEventListener('change', redraw);
      if (url) URL.revokeObjectURL(url);
      element.remove();
    },
  };
}

/**
 * The diagram side of a code block's view. While the block is set to
 * Mermaid it shows the picture under the code and hides the code, which
 * comes back while the cursor is in it, when the picture is clicked, and
 * whenever there is no picture to show (empty, or an error).
 */
export function createDiagramPart(options: {
  editor: Editor;
  getPos: () => number | undefined;
  /** The code block's element, which gets `is-diagram` and `shows-source`. */
  dom: HTMLElement;
  render: RenderDiagram | undefined;
}) {
  const { editor, getPos, dom, render } = options;
  let preview: ReturnType<typeof createDiagramPreview> | undefined;
  let state: DiagramState = 'waiting';
  let inside = false;
  let size = 0;

  function showSource(): void {
    dom.classList.toggle(
      'shows-source',
      !preview || inside || state === 'empty' || state === 'error',
    );
  }

  /** Puts the cursor at the end of the code, which shows it. */
  function reveal(): void {
    const pos = getPos();
    if (typeof pos !== 'number' || !editor.isEditable) return;
    editor
      .chain()
      .focus()
      .setTextSelection(pos + size - 1)
      .run();
  }

  function followSelection(): void {
    const pos = getPos();
    const { from, to } = editor.state.selection;
    const now = typeof pos === 'number' && from > pos && to < pos + size;
    if (now === inside) return;
    inside = now;
    showSource();
  }
  editor.on('selectionUpdate', followSelection);

  return {
    /** Follows the block's language and code. */
    follow(node: PMNode): void {
      size = node.nodeSize;
      const draws =
        node.attrs.language === DIAGRAM_LANGUAGE ? render : undefined;
      dom.classList.toggle('is-diagram', !!draws);
      if (draws && !preview) {
        preview = createDiagramPreview({
          render: draws,
          changed: (next) => {
            state = next;
            showSource();
          },
        });
        preview.element.addEventListener('click', reveal);
        dom.append(preview.element);
      } else if (!draws && preview) {
        preview.destroy();
        preview = undefined;
        state = 'waiting';
      }
      preview?.show(node.textContent);
      followSelection();
      showSource();
    },
    contains: (target: Node): boolean => !!preview?.element.contains(target),
    destroy(): void {
      editor.off('selectionUpdate', followSelection);
      preview?.destroy();
    },
  };
}

/**
 * Moves the cursor into a diagram's code from the line before or after it
 * (the code is hidden, so the arrow keys would pass it by). False when the
 * arrow should do what it always does.
 */
export function enterDiagram(
  editor: Editor,
  direction: 'up' | 'down' | 'left' | 'right',
): boolean {
  const { state, view } = editor;
  const { selection } = state;
  if (!selection.empty || !(selection instanceof TextSelection)) return false;
  const { $head } = selection;
  if ($head.parent.type.spec.code || $head.depth === 0) return false;
  if (!view.endOfTextblock(direction)) return false;
  const forward = direction === 'down' || direction === 'right';
  const edge = state.doc.resolve(forward ? $head.after() : $head.before());
  const next = Selection.findFrom(edge, forward ? 1 : -1, true);
  const block = next?.$head.parent;
  if (!next || !block?.type.spec.code) return false;
  if (block.attrs.language !== DIAGRAM_LANGUAGE) return false;
  view.dispatch(state.tr.setSelection(next).scrollIntoView());
  return true;
}
