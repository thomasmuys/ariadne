import type { CardRef } from './card.ts';

/*
 * What is being dragged on a board or list (#909): a card, to another
 * group, or a group's head, to another place. Redraws wait while either
 * is. A drag the card never hears the end of (it was redrawn, the system
 * cancelled it) ends from the document too, or the view would stay frozen
 * (PR #361).
 */

export type Dragged =
  { kind: 'card'; ref: CardRef } | { kind: 'group'; key: string; lane: string };

/** Where a drop lands: a group of a lane. */
export interface DropTarget {
  group: string;
  lane: string;
}

export class CardDrag {
  #dragged: Dragged | undefined;
  #ended: () => void;

  constructor(
    /** Clears the drop marks and draws what waited for the drag. */
    ended: () => void,
    /** Stops listening to the window once it aborts (the cards gone). */
    signal: AbortSignal,
  ) {
    this.#ended = ended;
    const stray = () => {
      if (this.#dragged) this.end();
    };
    const options = { capture: true, signal };
    document.addEventListener('dragend', stray, options);
    document.addEventListener('drop', () => setTimeout(stray, 0), options);
    document.addEventListener('pointerdown', stray, options);
  }

  get dragged(): Dragged | undefined {
    return this.#dragged;
  }

  start(dragged: Dragged, item: HTMLElement, event: DragEvent): void {
    this.#dragged = dragged;
    item.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // Some systems start no drag without data.
      event.dataTransfer.setData('text/plain', '');
    }
  }

  end(): void {
    this.#dragged = undefined;
    for (const item of document.querySelectorAll('.db-cards .dragging')) {
      item.classList.remove('dragging');
    }
    this.#ended();
  }

  /**
   * Makes `area` take drops for `target`: `accepts` says whether what is
   * dragged may land there, and `dropped` gets it.
   */
  accept(
    area: HTMLElement,
    target: DropTarget,
    accepts: (dragged: Dragged) => boolean,
    dropped: (dragged: Dragged, target: DropTarget) => void,
  ): void {
    const ok = () => this.#dragged !== undefined && accepts(this.#dragged);
    area.addEventListener('dragover', (event) => {
      if (!ok()) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      area.classList.add('drop-target');
    });
    area.addEventListener('dragleave', (event) => {
      // Crossing onto a card inside the area keeps the mark.
      const to = event.relatedTarget;
      if (!(to instanceof Node) || !area.contains(to)) {
        area.classList.remove('drop-target');
      }
    });
    area.addEventListener('drop', (event) => {
      const dragged = this.#dragged;
      if (!dragged || !accepts(dragged)) return;
      event.preventDefault();
      area.classList.remove('drop-target');
      this.end();
      dropped(dragged, target);
    });
  }
}
