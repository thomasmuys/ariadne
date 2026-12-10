import type { Project } from '@ariadne/contracts';
import { dropIndex } from './rail-moves.ts';

export interface RailDragOptions {
  /** The lists whose tiles can be dragged. */
  lists: readonly HTMLElement[];
  projects(): readonly Project[];
  /** Moves `project` to `index` among all projects. */
  move(project: Project, index: number): void;
  /** A drag ended, dropped or not: redraws held back can run. */
  ended(): void;
}

export interface RailDrag {
  /** Whether a tile is being dragged, so redraws wait. */
  readonly active: boolean;
}

const tileOf = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest<HTMLElement>('.rail-tile') ?? undefined)
    : undefined;

/**
 * Drag a project's tile to reorder it within its list. A marker shows
 * whether it lands before or after the tile under the pointer. Moving
 * between pinned and other projects is the menu's job, so tiles of the
 * other list refuse the drop.
 */
export function attachRailDrag(options: RailDragOptions): RailDrag {
  let dragging: string | undefined;
  const find = (id: string | undefined) =>
    options.projects().find((project) => project.id === id);

  function clearMarks(): void {
    for (const list of options.lists) {
      for (const tile of list.querySelectorAll<HTMLElement>('[data-drop]')) {
        delete tile.dataset.drop;
      }
    }
  }

  function end(): void {
    if (dragging === undefined) return;
    dragging = undefined;
    clearMarks();
    options.ended();
  }

  /** The tile under the pointer, if the dragged one may land beside it. */
  function target(event: DragEvent): HTMLElement | undefined {
    const tile = tileOf(event.target);
    const from = find(dragging);
    const over = find(tile?.dataset.id);
    if (!from || !over || from.id === over.id) return undefined;
    return from.pinned === over.pinned ? tile : undefined;
  }

  for (const list of options.lists) {
    list.addEventListener('dragstart', (event) => {
      const tile = tileOf(event.target);
      if (!tile || !event.dataTransfer) return;
      dragging = tile.dataset.id;
      event.dataTransfer.effectAllowed = 'move';
      // A type of its own, so a tile dropped on a page or field types nothing.
      event.dataTransfer.setData('application/x-ariadne-project', tile.title);
    });
    list.addEventListener('dragover', (event) => {
      const tile = target(event);
      clearMarks();
      if (!tile) return;
      event.preventDefault();
      const box = tile.getBoundingClientRect();
      tile.dataset.drop =
        event.clientY > box.top + box.height / 2 ? 'after' : 'before';
    });
    list.addEventListener('drop', (event) => {
      const tile = target(event);
      const from = find(dragging);
      const after = tile?.dataset.drop === 'after';
      end();
      if (!tile?.dataset.id || !from) return;
      event.preventDefault();
      const index = dropIndex(
        options.projects(),
        from.id,
        tile.dataset.id,
        after,
      );
      if (index !== undefined) options.move(from, index);
    });
  }
  // A drag that ends anywhere, or loses its own events, must not hold the
  // rail's redraws forever (lessons, PR #361).
  document.addEventListener('dragend', end);
  document.addEventListener('drop', end);

  return {
    get active() {
      return dragging !== undefined;
    },
  };
}
