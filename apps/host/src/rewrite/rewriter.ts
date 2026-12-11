import {
  MAX_REWRITE_CHARS,
  type AiChoice,
  type RewriteAsk,
} from '@ariadne/contracts';
import type { AiService } from '../ai/ai.ts';
import { RpcError } from '../rpc.ts';
import { cleanAnswer, rewritePrompt } from './prompt.ts';

/** One rewrite to start, as `rewrite.start` takes it, bytes decoded. */
export interface RewriteRequest {
  id: string;
  ask: RewriteAsk;
  selection: Uint8Array;
  before: string;
  after: string;
  draft?: Uint8Array | undefined;
  ai: AiChoice;
  projectId: string | null;
}

/** Hears how one rewrite goes; contents are Yjs updates of page content. */
export interface RewriteListener {
  progress(content: Uint8Array): void;
  /** The whole suggestion, or why there is none; neither once stopped. */
  done(content: Uint8Array | null, error: string | null): void;
}

export interface RewriterOptions {
  ai: Pick<AiService, 'complete'>;
  /** Page content (a Yjs update) as Markdown, as agents read it. */
  toMarkdown(content: Uint8Array): string;
  /** Markdown as page content; throws for Markdown too big to keep. */
  toContent(markdown: string): Uint8Array;
  /** Least time between two progress events of one rewrite. */
  progressMs?: number;
  /** Most rewrites running at once, over every window. */
  maxRunning?: number;
}

/** Most streamed text shown while a suggestion comes in. */
const MAX_STREAMED_CHARS = 3 * MAX_REWRITE_CHARS;

/** The longest answer asked of a local model. */
const MAX_OUTPUT_TOKENS = 8_192;

interface Running {
  abort: AbortController;
  /** Who started it (a client connection), to stop it when they leave. */
  owner: object;
}

/**
 * Ask AI's rewrites of selected text: each asks the model once, without
 * tools, and streams its suggestion as page content. A rewrite changes
 * nothing in the workspace; the user's editor applies the suggestion.
 */
export class Rewriter {
  readonly #options: RewriterOptions;
  readonly #running = new Map<string, Running>();

  constructor(options: RewriterOptions) {
    this.#options = options;
  }

  /**
   * Starts `request` and returns at once; `listener` hears the rest.
   * Throws an `RpcError` in words for the user when it cannot start.
   */
  start(request: RewriteRequest, owner: object, listener: RewriteListener) {
    const { maxRunning = 4 } = this.#options;
    if (this.#running.has(request.id))
      throw new RpcError('bad_request', 'That rewrite is already running.');
    if (this.#running.size >= maxRunning)
      throw new RpcError(
        'bad_request',
        'Too many rewrites at once. Wait for one to finish.',
      );
    const markdown = this.#markdown(request.selection);
    if (!markdown.trim())
      throw new RpcError('bad_request', 'Select text to rewrite.');
    const draft = request.draft && this.#markdown(request.draft);
    const running = { abort: new AbortController(), owner };
    this.#running.set(request.id, running);
    void this.#run({ request, markdown, draft, running, listener })
      // A listener that throws (a client gone mid-send) ends only this one.
      .catch(() => undefined)
      .finally(() => this.#halt(request.id, running));
  }

  /**
   * Stops rewrite `id` if `owner` started it; false when it is not running.
   */
  stop(id: string, owner: object): boolean {
    const running = this.#running.get(id);
    if (running?.owner !== owner) return false;
    this.#halt(id, running);
    return true;
  }

  /** Stops every rewrite `owner` started, as when its window closes. */
  drop(owner: object): void {
    for (const [id, running] of this.#running)
      if (running.owner === owner) this.#halt(id, running);
  }

  /** Stops every rewrite before the host stops. */
  close(): void {
    for (const [id, running] of this.#running) this.#halt(id, running);
  }

  /**
   * Stops `running` and frees its place at once, so a stopped rewrite still
   * winding down never counts against `maxRunning`.
   */
  #halt(id: string, running: Running): void {
    running.abort.abort();
    if (this.#running.get(id) === running) this.#running.delete(id);
  }

  /** `content` as Markdown, refused when unreadable or too long. */
  #markdown(content: Uint8Array): string {
    let markdown: string;
    try {
      markdown = this.#options.toMarkdown(content);
    } catch {
      throw new RpcError('bad_request', 'The selected text could not be read.');
    }
    if (markdown.length > MAX_REWRITE_CHARS)
      throw new RpcError(
        'bad_request',
        `Select less text: the assistant rewrites up to ${MAX_REWRITE_CHARS.toLocaleString('en')} characters at once.`,
      );
    return markdown;
  }

  async #run({
    request,
    markdown,
    draft,
    running,
    listener,
  }: {
    request: RewriteRequest;
    markdown: string;
    draft: string | undefined;
    running: Running;
    listener: RewriteListener;
  }): Promise<void> {
    const { signal } = running.abort;
    const progress = new Progress(this.#options.progressMs ?? 120, (text) => {
      const content = this.#content(cleanAnswer(text, markdown));
      if (content && !signal.aborted) listener.progress(content);
    });
    let answer: string;
    try {
      answer = await this.#options.ai.complete(request.ai, {
        ...rewritePrompt({ ...request, markdown, draft }),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        signal,
        onText: (piece) => progress.add(piece),
        projectId: request.projectId,
      });
    } catch (error) {
      progress.stop();
      if (signal.aborted) return listener.done(null, null);
      return listener.done(
        null,
        error instanceof RpcError
          ? error.message
          : 'The assistant could not answer. Try again.',
      );
    }
    progress.stop();
    if (signal.aborted) return listener.done(null, null);
    const suggestion = cleanAnswer(answer, markdown);
    if (!suggestion)
      return listener.done(null, 'The assistant wrote nothing. Try again.');
    const content = this.#content(suggestion);
    listener.done(
      content ?? null,
      content ? null : 'The suggestion was too long to show. Try again.',
    );
  }

  /** Markdown as page content; undefined when it is too big to keep. */
  #content(markdown: string): Uint8Array | undefined {
    try {
      return this.#options.toContent(markdown);
    } catch {
      // The parser's caps refused it: the caller says so, or skips a step.
      return undefined;
    }
  }
}

/**
 * Collects streamed text and hands all of it so far to `send` at most once
 * every `ms`, so a long answer costs a few events, not one per word.
 */
class Progress {
  #text = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #ms: number;
  readonly #send: (text: string) => void;

  constructor(ms: number, send: (text: string) => void) {
    this.#ms = ms;
    this.#send = send;
  }

  add(piece: string): void {
    // Past this, the answer is cut short anyway: stop parsing more.
    if (this.#text.length > MAX_STREAMED_CHARS) return;
    this.#text += piece;
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.#send(this.#text);
    }, this.#ms);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
