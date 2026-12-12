/*
 * An item dragged between days (#910): a calendar's item to another day,
 * or an item with no date onto a day or the timeline. It carries the day
 * it was picked up on, so a range moves by the days between that and the
 * day it lands on. Redraws wait while one is dragged; a drag the item
 * never hears the end of (it was redrawn, the system cancelled it) ends
 * from the document too, or the view would stay frozen (PR #361).
 */

export interface Dragged {
  id: string;
  /** The day it was picked up on, or null from the list of undated items. */
  from: string | null;
}

export class ItemDrag {
  #dragged: Dragged | undefined;
  #root: HTMLElement;
  #ended: () => void;

  constructor(
    /** Holds the items, to clear their drag marks. */
    root: HTMLElement,
    /** Draws what waited for the drag. */
    ended: () => void,
  ) {
    this.#root = root;
    this.#ended = ended;
  }

  /** Ends a drag that never heard its own end. */
  readonly stray = (): void => {
    if (this.#dragged) this.end();
  };

  /** Starts following stray ends; `stop` takes the listeners off. */
  follow(): () => void {
    const late = () => setTimeout(this.stray, 0);
    document.addEventListener('dragend', this.stray, true);
    document.addEventListener('drop', late, true);
    document.addEventListener('pointerdown', this.stray, true);
    return () => {
      document.removeEventListener('dragend', this.stray, true);
      document.removeEventListener('drop', late, true);
      document.removeEventListener('pointerdown', this.stray, true);
    };
  }

  get dragged(): Dragged | undefined {
    return this.#dragged;
  }

  /** Makes `handle` drag `dragged`. */
  draggable(handle: HTMLElement, dragged: Dragged): void {
    handle.draggable = true;
    handle.addEventListener('dragstart', (event) => {
      this.#dragged = dragged;
      handle.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        // Some systems start no drag without data.
        event.dataTransfer.setData('text/plain', '');
      }
    });
    handle.addEventListener('dragend', this.stray);
  }

  end(): void {
    this.#dragged = undefined;
    for (const marked of this.#root.querySelectorAll('.dragging')) {
      marked.classList.remove('dragging');
    }
    for (const marked of this.#root.querySelectorAll('.drop-target')) {
      marked.classList.remove('drop-target');
    }
    this.#ended();
  }

  /**
   * Makes `area` take dropped items: `dropped` gets the item and the drop,
   * to find the day it landed on.
   */
  accept(
    area: HTMLElement,
    dropped: (dragged: Dragged, event: DragEvent) => void,
  ): void {
    area.addEventListener('dragover', (event) => {
      if (!this.#dragged) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      area.classList.add('drop-target');
    });
    area.addEventListener('dragleave', (event) => {
      // Crossing onto an item inside the area keeps the mark.
      const to = event.relatedTarget;
      if (!(to instanceof Node) || !area.contains(to)) {
        area.classList.remove('drop-target');
      }
    });
    area.addEventListener('drop', (event) => {
      const dragged = this.#dragged;
      if (!dragged) return;
      event.preventDefault();
      this.end();
      dropped(dragged, event);
    });
  }
}
