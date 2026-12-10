/**
 * Turns text into vectors for search by meaning. The host runs the model
 * itself, so page text never leaves the machine.
 */
export interface Embedder {
  /**
   * Names the model and how its input is prepared. Stored with the vectors:
   * when it changes, everything is embedded again.
   */
  readonly id: string;
  /** Length of every vector. */
  readonly dimensions: number;
  /** One unit-length vector per text, in order. */
  embed(texts: readonly string[]): Promise<Float32Array[]>;
  /** Frees the model. */
  dispose?(): Promise<void>;
}

/**
 * Multilingual (about 50 languages, Dutch and French among them), 384
 * dimensions, about 120 MB quantized. Its scores spread widely, so one
 * threshold separates related text from unrelated text. See DECISIONS.md.
 */
export const LOCAL_MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const LOCAL_DIMENSIONS = 384;

/**
 * Threads the model may use. Indexing runs in the background and should not
 * take every core away from the rest of the machine.
 */
const MODEL_THREADS = 2;

type FeatureExtractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: true },
) => Promise<{ dims: number[]; data: Float32Array }>;

/**
 * Runs the local model with transformers.js on onnxruntime-node. The model is
 * downloaded from Hugging Face into `cacheDir` the first time, then loaded
 * from there.
 */
export class LocalEmbedder implements Embedder {
  // Not pinned to a commit: transformers.js 4.3 then goes online on every
  // load, even with the files cached, and offline starts would fail.
  readonly id = `${LOCAL_MODEL}@q8`;
  readonly dimensions = LOCAL_DIMENSIONS;
  #cacheDir: string;
  #loading:
    Promise<FeatureExtractor & { dispose(): Promise<void> }> | undefined;
  /** Calls into the model that have not returned yet. */
  #inFlight = new Set<Promise<unknown>>();

  constructor({ cacheDir }: { cacheDir: string }) {
    this.#cacheDir = cacheDir;
  }

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const extract = await this.#model();
    const running = extract([...texts], { pooling: 'mean', normalize: true });
    this.#inFlight.add(running);
    let output: Awaited<typeof running>;
    try {
      output = await running;
    } finally {
      this.#inFlight.delete(running);
    }
    const size = output.dims.at(-1) ?? this.dimensions;
    return texts.map((_, i) => output.data.slice(i * size, (i + 1) * size));
  }

  dispose(): Promise<void> {
    const loading = this.#loading;
    this.#loading = undefined;
    // Freed once it has arrived and every run on it has returned, never
    // during a run (that would crash onnxruntime), and without waiting here.
    if (loading) {
      const running = [...this.#inFlight];
      void loading.then(
        async (model) => {
          await Promise.allSettled(running);
          await model.dispose().catch(() => {});
        },
        () => {},
      );
    }
    return Promise.resolve();
  }

  #model() {
    if (this.#loading) return this.#loading;
    const loading = (async () => {
      // Loaded only when needed: it is large, and tests never use it.
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = this.#cacheDir;
      env.allowLocalModels = false;
      const extract = await pipeline('feature-extraction', LOCAL_MODEL, {
        dtype: 'q8',
        session_options: {
          intraOpNumThreads: MODEL_THREADS,
          interOpNumThreads: 1,
        },
      });
      return extract as unknown as FeatureExtractor & {
        dispose(): Promise<void>;
      };
    })();
    this.#loading = loading;
    // A failed load (no network yet) is tried again on the next call.
    loading.catch(() => {
      if (this.#loading === loading) this.#loading = undefined;
    });
    return loading;
  }
}
