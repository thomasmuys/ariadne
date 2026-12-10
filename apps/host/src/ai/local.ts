import {
  DEFAULT_LOCAL_SERVER,
  MAX_LOCAL_MODELS,
  ModelId,
  type LocalServer,
} from '@ariadne/contracts';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, type LanguageModel } from 'ai';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';

const URL_KEY = 'ai.localServer';

/** How Settings name the local server to the user. */
export const LOCAL_LABEL = 'The local model server';

/** Said before a reply from a model that refused the page's tools. */
export const NO_TOOLS_NOTE =
  'This model cannot use tools, so it answers from the page text and cannot change the page.';

/** A model on the local server at `url`. */
export function localModel(url: string, model: string): LanguageModel {
  // Local servers speak Chat Completions, not the newer Responses API,
  // and ignore the key the client insists on sending.
  return createOpenAI({ baseURL: url, apiKey: 'local', name: 'local' }).chat(
    model,
  );
}

/** Largest model list read from a server; Ollama's is a few KB. */
const MAX_LIST_BYTES = 1024 * 1024;

/** How long a server may take to list its models. */
const LIST_TIMEOUT_MS = 3000;

/** What OpenAI-compatible servers answer on `GET /models`. */
const ModelList = z.object({
  data: z.array(z.object({ id: z.string() }).loose()).max(10_000),
});

/**
 * The model server on the user's own computer (Ollama, LM Studio or any
 * OpenAI-compatible one): where it is, and which models it has. It needs no
 * key, so nothing secret is kept.
 */
export class LocalModels {
  #db: WorkspaceDb;
  #fetch: typeof fetch;

  constructor({
    db,
    fetch: fetcher = fetch,
  }: {
    db: WorkspaceDb;
    /** Tests pass a stand-in server. */
    fetch?: typeof fetch;
  }) {
    this.#db = db;
    this.#fetch = fetcher;
  }

  /** The server's address, without a trailing slash. */
  url(): string {
    return (
      this.#db
        .select({ value: workspaceMeta.value })
        .from(workspaceMeta)
        .where(eq(workspaceMeta.key, URL_KEY))
        .get()?.value ?? DEFAULT_LOCAL_SERVER
    );
  }

  setUrl(url: string): void {
    this.#db
      .insert(workspaceMeta)
      .values({ key: URL_KEY, value: url })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value: url } })
      .run();
  }

  /** Asks the server for its models. Never throws: a failure is in `error`. */
  async server(): Promise<LocalServer> {
    const url = this.url();
    try {
      return { url, models: await this.#list(url), error: null };
    } catch (error) {
      return { url, models: [], error: listError(error, url) };
    }
  }

  async #list(url: string): Promise<string[]> {
    const response = await this.#fetch(`${url}/models`, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServerAnswer(response.status);
    }
    const text = await readCapped(response, MAX_LIST_BYTES);
    const parsed = ModelList.safeParse(parseJson(text));
    if (!parsed.success) throw new ServerAnswer(response.status);
    const ids = parsed.data.data
      .map((model) => model.id)
      .filter((id) => ModelId.safeParse(id).success);
    return [...new Set(ids)].slice(0, MAX_LOCAL_MODELS);
  }
}

/** A server answered, but not with a model list. */
class ServerAnswer extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: the schema check reports it as not a model server.
    return undefined;
  }
}

/** The body as text, or an error when it is larger than `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error('The model list is too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function listError(error: unknown, url: string): string {
  if (error instanceof ServerAnswer) {
    return `${url} answered, but not like a model server (${error.message}). Check the address; it usually ends in /v1.`;
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `${url} did not answer in time. Check the address.`;
  }
  if (isUnreachable(error)) return notRunning(url);
  const message = error instanceof Error ? error.message : String(error);
  return `${url} could not be asked: ${message.slice(0, 200)}`;
}

function notRunning(url: string): string {
  return `No model server answers at ${url}. Start Ollama or LM Studio, or check the address in AI settings.`;
}

/** Connection errors from Node's fetch keep the reason in `cause.code`. */
const UNREACHABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function isUnreachable(error: unknown): boolean {
  for (let depth = 0, at = error; depth < 4 && at; depth++) {
    if (typeof at !== 'object') return false;
    if ('code' in at && UNREACHABLE.has(String(at.code))) return true;
    at = 'cause' in at ? at.cause : undefined;
  }
  return false;
}

/**
 * Why a reply from the local server failed, in words for the user, or
 * undefined to fall back to the general description.
 */
export function localChatError(
  error: unknown,
  url: string,
  model: string,
): string | undefined {
  if (isUnreachable(error)) return notRunning(url);
  if (APICallError.isInstance(error) && error.statusCode === 404) {
    // A wrong address answers 404 too, without naming the model.
    if (!`${error.responseBody ?? ''}`.slice(0, 2000).includes(model))
      return `${url} has no chat endpoint. Check the address; it usually ends in /v1.`;
    return `The server at ${url} has no model named ${model}. Pick one it lists, or add it there first (for Ollama: ollama pull ${model}).`;
  }
  return undefined;
}

/** Whether a server refused the request because the model has no tools. */
export function refusedTools(error: unknown): boolean {
  if (!APICallError.isInstance(error) || error.statusCode !== 400) return false;
  const text = `${error.message} ${error.responseBody ?? ''}`.slice(0, 2000);
  return text.toLowerCase().includes('does not support tools');
}
