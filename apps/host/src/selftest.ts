import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import { LocalEmbedder } from './embeddings.ts';
import { DEFAULT_MIN_SCORE } from './semantic.ts';

const dot = (a: Float32Array, b: Float32Array) =>
  a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);

/**
 * Checks that search by meaning works in this build: sqlite-vec loads, the
 * model downloads and runs, and the issue's example finds its page. Run by
 * the Windows build with `ARIADNE_SELFTEST=semantic`. Throws on failure.
 */
export async function semanticSelfTest(cacheDir: string): Promise<string> {
  const db = new Database(':memory:');
  let vec: string;
  try {
    sqliteVec.load(db);
    vec = db.prepare('SELECT vec_version()').pluck().get() as string;
  } finally {
    db.close();
  }
  const embedder = new LocalEmbedder({ cacheDir });
  try {
    const [query, related, unrelated] = await embedder.embed([
      'enemy spawning',
      'Combat design\nWave generation: every round the director sends a bigger group of monsters.',
      'Groceries\nMilk, bread, eggs and coffee.',
    ]);
    if (!query || !related || !unrelated) throw new Error('No vectors');
    const near = dot(query, related);
    const far = dot(query, unrelated);
    if (near < DEFAULT_MIN_SCORE || far >= DEFAULT_MIN_SCORE) {
      throw new Error(
        `Scores out of range: related ${near.toFixed(3)}, unrelated ${far.toFixed(3)}`,
      );
    }
    return `sqlite-vec ${vec}, related ${near.toFixed(3)}, unrelated ${far.toFixed(3)}`;
  } finally {
    await embedder.dispose();
  }
}
