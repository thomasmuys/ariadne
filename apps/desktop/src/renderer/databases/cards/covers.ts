import { MAX_COVERS, type Page } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { latestAnswerPer } from '../../latest-answer.ts';

/*
 * Gallery covers (#909): each card's first image, asked for when the card
 * is drawn and kept until its page changes. Cards drawn in the same frame
 * ask together.
 */

interface Known {
  /** The page's `updatedAt` when it was asked for. */
  stamp: string;
  src: string | null;
}

export interface CoversOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Some covers came in: draw the cards again. */
  changed(): void;
}

export class Covers {
  #options: CoversOptions;
  #database: string | undefined;
  #known = new Map<string, Known>();
  /** Rows to ask for at the next frame, with their page's stamp. */
  #wanted = new Map<string, string>();
  #frame: number | undefined;
  #answers = latestAnswerPer<string>(() => this.#database !== undefined);

  constructor(options: CoversOptions) {
    this.#options = options;
  }

  /** Follows database `id`, forgetting the last one's covers. */
  show(id: string | undefined): void {
    if (id === this.#database) return;
    this.#database = id;
    this.#known.clear();
    this.#wanted.clear();
    this.#answers.drop();
  }

  /**
   * The cover of `page`: its address, null for none, or undefined while it
   * is asked for (it is, at the next frame).
   */
  of(page: Page): string | null | undefined {
    const known = this.#known.get(page.id);
    if (known?.stamp === page.updatedAt) return known.src;
    this.#wanted.set(page.id, page.updatedAt);
    if (this.#frame !== undefined) return known?.src;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      void this.#ask();
    });
    return known?.src;
  }

  async #ask(): Promise<void> {
    const databaseId = this.#database;
    const wanted = [...this.#wanted].slice(0, MAX_COVERS);
    for (const [id] of wanted) this.#wanted.delete(id);
    if (!databaseId || wanted.length === 0) return;
    const asked = new Map(
      wanted.map(([id, stamp]) => [
        id,
        { stamp, asked: this.#answers.ask(id) },
      ]),
    );
    try {
      const covers = await this.#options.api.call('databases.covers', {
        databaseId,
        ids: wanted.map(([id]) => id),
      });
      let any = false;
      for (const { id, src } of covers) {
        const mine = asked.get(id);
        if (!mine || mine.asked.stale()) continue;
        this.#known.set(id, { stamp: mine.stamp, src });
        any = true;
      }
      if (any) this.#options.changed();
    } catch (error) {
      // A card without its cover still shows; the next draw asks again.
      console.warn('[databases] could not read covers', error);
    }
    if (this.#wanted.size > 0) void this.#ask();
  }
}
