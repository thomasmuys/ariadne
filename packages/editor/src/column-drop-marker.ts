import type { EditorView } from '@tiptap/pm/view';
import type { Side } from './column-moves.ts';

/**
 * The upright line that shows where a block dropped beside another goes,
 * in place of ProseMirror's level drop line.
 */
export function besideMarker(view: EditorView) {
  const host = view.dom.parentElement;
  const marker = document.createElement('div');
  marker.className = 'column-drop-marker';
  marker.hidden = true;
  const note = document.createElement('div');
  note.className = 'column-drop-note';
  note.setAttribute('role', 'status');
  host?.append(marker, note);
  let timer: ReturnType<typeof setTimeout>;
  const clearNote = () => {
    clearTimeout(timer);
    note.textContent = '';
  };
  return {
    explain(event: DragEvent) {
      if (!host) return;
      clearNote();
      const bounds = host.getBoundingClientRect();
      note.textContent = 'A row holds up to five columns';
      const left = event.clientX - bounds.left - note.offsetWidth / 2;
      note.style.left = `${Math.max(0, Math.min(left, bounds.width - note.offsetWidth))}px`;
      note.style.top = `${event.clientY - bounds.top}px`;
      timer = setTimeout(clearNote, 3000);
    },
    clearNote,
    show(
      beside: { side: Side; rect: DOMRect; full: boolean } | undefined,
    ): void {
      host?.classList.toggle('drop-beside', !!beside);
      marker.hidden = !beside || beside.full;
      if (!beside || beside.full || !host) return;
      const hostRect = host.getBoundingClientRect();
      const { rect, side } = beside;
      const x = side === 'left' ? rect.left - 6 : rect.right + 4;
      marker.style.left = `${x - hostRect.left}px`;
      marker.style.top = `${rect.top - hostRect.top}px`;
      marker.style.height = `${rect.height}px`;
    },
    remove(): void {
      host?.classList.remove('drop-beside');
      marker.remove();
      clearNote();
      note.remove();
    },
  };
}
