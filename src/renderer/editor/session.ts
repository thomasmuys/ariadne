import type { Node } from '@tiptap/pm/model';

export interface IncomingRevision {
  readonly revision: number;
  readonly document: Node;
}

// Renderer-only, in-memory feasibility state. These revision numbers are
// synthetic labels, not accepted application revisions or write authority.
export class ProofSession {
  revision = 1;
  baseline: Node;
  local: Node;
  pending: IncomingRevision | null = null;
  readonly copies: Node[] = [];
  composing = false;
  generation = 0;

  constructor(document: Node) {
    this.baseline = document;
    this.local = document;
  }

  get dirty(): boolean {
    return !this.local.eq(this.baseline);
  }

  update(document: Node): void {
    // A new editor (including a StrictMode mount) owns new schema identities.
    // Rebind only at that boundary, never serialize the note on ordinary input.
    if (document.type !== this.baseline.type)
      this.baseline = document.type.schema.nodeFromJSON(this.baseline.toJSON());
    this.local = document;
  }

  receive(incoming: IncomingRevision): boolean {
    if (
      !Number.isSafeInteger(incoming.revision) ||
      incoming.revision <= this.revision ||
      incoming.revision <= (this.pending?.revision ?? 0)
    )
      return false;
    incoming.document.check();
    this.pending = incoming;
    return true;
  }

  openIncoming(): boolean {
    if (this.composing || !this.pending) return false;
    if (this.dirty) this.copies.push(this.local);
    this.revision = this.pending.revision;
    this.baseline = this.pending.document;
    this.local = this.pending.document;
    this.pending = null;
    this.generation += 1;
    return true;
  }
}
