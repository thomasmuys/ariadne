import type { ArtifactSummary } from '@ariadne/contracts';

/**
 * The artifacts the window knows of, kept current from host events. Every
 * change bumps `version`, so a list fetched before a change landed is
 * known to be older than it and is not taken.
 */
export class ArtifactList {
  #items = new Map<string, ArtifactSummary>();
  /** Deleted since the window started, so an older list can't bring them back. */
  #removed = new Set<string>();
  #version = 0;
  #ready = false;

  get version(): number {
    return this.#version;
  }

  /** False until a whole list has been taken. */
  get ready(): boolean {
    return this.#ready;
  }

  /** Every artifact, most recently changed first. */
  all(): ArtifactSummary[] {
    return [...this.#items.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  get(id: string): ArtifactSummary | undefined {
    return this.#items.get(id);
  }

  /**
   * Takes a fetched list, unless something changed since it was asked for
   * at `askedAt`. Returns whether it was taken.
   */
  take(list: ArtifactSummary[], askedAt: number): boolean {
    if (askedAt !== this.#version) return false;
    this.#items = new Map(list.map((artifact) => [artifact.id, artifact]));
    this.#ready = true;
    return true;
  }

  /**
   * Takes a list that may be older than changes pushed since: each artifact
   * only where no newer copy is here and it was not deleted meanwhile.
   */
  merge(list: ArtifactSummary[]): void {
    for (const artifact of list) {
      if (this.#removed.has(artifact.id)) continue;
      const known = this.#items.get(artifact.id);
      if (!known || known.updatedAt < artifact.updatedAt)
        this.#items.set(artifact.id, artifact);
    }
    this.#ready = true;
  }

  /** Keeps a changed artifact, unless a newer copy is already here. */
  put(artifact: ArtifactSummary): void {
    this.#version += 1;
    // A late answer about one deleted meanwhile must not bring it back.
    if (this.#removed.has(artifact.id)) return;
    const known = this.#items.get(artifact.id);
    if (known && known.updatedAt > artifact.updatedAt) return;
    this.#items.set(artifact.id, artifact);
  }

  remove(id: string): void {
    this.#version += 1;
    this.#items.delete(id);
    this.#removed.add(id);
  }
}
