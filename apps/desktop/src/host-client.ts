import {
  hostSubprotocols,
  HostEvent,
  RpcMethods,
  RpcResponse,
  type HealthResponse,
  type HostToken,
  type RpcMethodName,
  type RpcInput,
  type RpcResult,
} from '@ariadne/contracts';
import { WebSocket, type RawData } from 'ws';

/** A WebSocket message as text, in whichever form `ws` hands it over. */
export function messageText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString();
  if (Array.isArray(data)) return Buffer.concat(data).toString();
  return Buffer.from(data).toString();
}

/** Where to reach the host and how to prove who we are. */
export interface HostEndpoint {
  url: string;
  token: HostToken;
}

export type HostConnectionState =
  | { status: 'connecting' }
  | { status: 'connected'; health: HealthResponse }
  | {
      status: 'reconnecting';
      attempt: number;
      retryInMs: number;
      /** Why the last attempt failed, when known. */
      reason?: string;
    }
  | { status: 'stopped' };

export interface HostClientOptions {
  /**
   * Called before every connection attempt, so a host that restarted with a
   * new port or token is still found.
   */
  endpoint: () => Promise<HostEndpoint>;
  /** First retry delay; doubles on each failure up to `maxRetryMs`. */
  initialRetryMs?: number;
  maxRetryMs?: number;
  /** How long a call waits for its answer. */
  callTimeoutMs?: number;
  /** How often to ping the host; a missed pong drops the connection. */
  heartbeatMs?: number;
  /**
   * Called when the host stops answering (a missed pong, a timed-out
   * `health` call or opening handshake), so whoever started it can replace
   * it. Resolve to true when the host is being restarted; the status line
   * then says so. The client reconnects either way.
   */
  onUnresponsive?: (endpoint: HostEndpoint) => Promise<boolean> | void;
}

interface PendingCall {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * The desktop app's connection to the host. Keeps one WebSocket open,
 * reconnects with capped backoff when it drops, and validates every answer
 * against the contracts.
 */
export class HostClient {
  #options: Required<Omit<HostClientOptions, 'endpoint' | 'onUnresponsive'>> &
    Pick<HostClientOptions, 'endpoint' | 'onUnresponsive'>;
  #socket: WebSocket | undefined;
  #state: HostConnectionState = { status: 'connecting' };
  #listeners = new Set<(state: HostConnectionState) => void>();
  #eventListeners = new Set<(event: HostEvent) => void>();
  #pending = new Map<string, PendingCall>();
  #nextId = 1;
  #attempt = 0;
  #retryTimer: NodeJS.Timeout | undefined;
  #heartbeat: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(options: HostClientOptions) {
    this.#options = {
      initialRetryMs: 250,
      maxRetryMs: 5000,
      callTimeoutMs: 10_000,
      heartbeatMs: 20_000,
      ...options,
    };
  }

  get state(): HostConnectionState {
    return this.#state;
  }

  /** Calls `listener` on every state change. Returns an unsubscribe function. */
  onState(listener: (state: HostConnectionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Calls `listener` for every event the host pushes. Returns an unsubscribe function. */
  onEvent(listener: (event: HostEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  /** Starts connecting. Reconnects on its own until `stop()`. */
  start(): void {
    void this.#connect();
  }

  /** Closes the connection and stops reconnecting. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#retryTimer);
    clearInterval(this.#heartbeat);
    this.#socket?.close(1000, 'Client stopped');
    this.#socket = undefined;
    this.#failPending(new Error('Client stopped'));
    this.#setState({ status: 'stopped' });
  }

  /** Calls a host method. Rejects if not connected or on an error answer. */
  call<M extends RpcMethodName>(
    method: M,
    params?: RpcInput<M>,
  ): Promise<RpcResult<M>> {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected to the host'));
    }
    const id = String(this.#nextId++);
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new CallTimeoutError(`${method} timed out`));
      }, this.#options.callTimeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    }).then(
      (result) => RpcMethods[method].result.parse(result) as RpcResult<M>,
    );
  }

  /**
   * Read through a call, not the field: `stop()` can run during any `await`,
   * and TypeScript would keep the answer of a check made before it.
   */
  #isStopped(): boolean {
    return this.#stopped;
  }

  async #connect(): Promise<void> {
    if (this.#stopped) return;
    let endpoint: HostEndpoint;
    try {
      endpoint = await this.#options.endpoint();
    } catch (error) {
      this.#scheduleRetry(errorMessage(error));
      return;
    }
    if (this.#isStopped()) return;

    let socket: WebSocket;
    try {
      socket = new WebSocket(endpoint.url, hostSubprotocols(endpoint.token));
    } catch (error) {
      this.#scheduleRetry(errorMessage(error));
      return;
    }
    this.#socket = socket;
    let lastError: string | undefined;
    let alive = true;
    let hung = false;
    const stoppedAnswering = () => {
      hung = true;
      lastError = 'The host stopped answering';
      socket.terminate();
    };
    // A hung host still accepts the connection but never upgrades it.
    const handshake = setTimeout(() => {
      if (socket.readyState === WebSocket.CONNECTING) stoppedAnswering();
    }, this.#options.callTimeoutMs);

    socket.on('message', (data) => this.#onMessage(messageText(data)));
    socket.on('pong', () => {
      alive = true;
    });
    socket.on('error', (error) => {
      // 'close' follows and schedules the retry.
      lastError = error.message;
    });
    socket.on('close', () => {
      clearTimeout(handshake);
      if (this.#socket !== socket) return;
      clearInterval(this.#heartbeat);
      this.#socket = undefined;
      this.#failPending(new Error('Connection to the host closed'));
      // Reported before the retry, so the next endpoint() waits for the check.
      const restarting = hung
        ? this.#options.onUnresponsive?.(endpoint)
        : undefined;
      this.#scheduleRetry(lastError);
      void Promise.resolve(restarting).then((restarted) => {
        if (restarted === true && this.#state.status === 'reconnecting') {
          this.#setState({
            ...this.#state,
            reason: 'The host stopped answering; restarting it',
          });
        }
      });
    });
    socket.on('open', () => {
      clearTimeout(handshake);
      clearInterval(this.#heartbeat);
      // A half-open socket (after sleep or a network change) never closes on
      // its own: drop it when a ping goes unanswered.
      this.#heartbeat = setInterval(() => {
        if (!alive) {
          stoppedAnswering();
          return;
        }
        alive = false;
        socket.ping();
      }, this.#options.heartbeatMs);
      void this.call('health').then(
        (health) => {
          if (this.#socket !== socket) return;
          this.#attempt = 0;
          this.#setState({ status: 'connected', health });
        },
        (error: unknown) => {
          if (error instanceof CallTimeoutError) return stoppedAnswering();
          lastError = errorMessage(error);
          socket.terminate();
        },
      );
    });
  }

  #onMessage(raw: string): void {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const event = HostEvent.safeParse(json);
    if (event.success) {
      for (const listener of this.#eventListeners) {
        try {
          listener(event.data);
        } catch (error) {
          console.error('[host-client] event listener failed', error);
        }
      }
      return;
    }
    const parsed = RpcResponse.safeParse(json);
    if (!parsed.success || parsed.data.id === null) return;
    const call = this.#pending.get(parsed.data.id);
    if (!call) return;
    this.#pending.delete(parsed.data.id);
    clearTimeout(call.timer);
    if ('error' in parsed.data) {
      call.reject(
        new Error(`${parsed.data.error.code}: ${parsed.data.error.message}`),
      );
    } else {
      call.resolve(parsed.data.result);
    }
  }

  #scheduleRetry(reason?: string): void {
    if (this.#stopped) return;
    this.#attempt += 1;
    const retryInMs = Math.min(
      this.#options.initialRetryMs * 2 ** (this.#attempt - 1),
      this.#options.maxRetryMs,
    );
    this.#setState({
      status: 'reconnecting',
      attempt: this.#attempt,
      retryInMs,
      ...(reason === undefined ? {} : { reason }),
    });
    clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(() => void this.#connect(), retryInMs);
  }

  #failPending(error: Error): void {
    for (const call of this.#pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    this.#pending.clear();
  }

  #setState(state: HostConnectionState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }
}

/** A call the host did not answer in time. */
export class CallTimeoutError extends Error {}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
