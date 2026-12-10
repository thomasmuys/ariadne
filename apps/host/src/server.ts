import {
  type AgentAccess,
  DEFAULT_HOST_PORT,
  type HostEvent,
  HostToken,
  RPC_SUBPROTOCOL,
  tokenFromSubprotocols,
} from '@ariadne/contracts';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import * as Y from 'yjs';
import { isAutomated } from './origins.ts';
import { AgentRuns, type RunQuery } from './agent-runs.ts';
import { AiService, type ModelFactory } from './ai.ts';
import { CommentStore } from './comments.ts';
import { DailyNotes } from './daily.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import type { Embedder } from './embeddings.ts';
import { agentAccessProblem, health } from './health.ts';
import { addToInbox } from './inbox.ts';
import { FileStore } from './files.ts';
import { LinkPreviewer } from './links.ts';
import { toMarkdown } from './markdown.ts';
import { DEFAULT_MCP_PORT, startMcp, type RunningMcp } from './mcp.ts';
import { PageStore } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { Runs } from './runs.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';
import { SemanticIndex } from './semantic.ts';
import { ShortcutStore } from './shortcuts.ts';
import { TaskStore } from './tasks.ts';
import { TemplateService } from './templates.ts';
import { tokensMatch } from './token.ts';

/** Largest message a client may send, in bytes. */
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

/** How long shutdown waits for clients and in-flight calls before forcing. */
const SHUTDOWN_GRACE_MS = 1000;
/** How often the host deletes pages that stayed in the trash too long. */
const TRASH_PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** One client connection and the pages it has open. */
interface Connection {
  socket: WebSocket;
  watching: Set<string>;
  /** Runs whose events this client follows. */
  watchingRuns: Set<string>;
}

export interface HostOptions {
  /** Path of the workspace SQLite file, or `:memory:`. */
  databasePath: string;
  /**
   * Secret every client must present (see `hostSubprotocols`). Any local
   * process can reach 127.0.0.1, so the host never runs without one.
   */
  token: HostToken;
  /** Port to listen on. 0 picks a free port. Defaults to `DEFAULT_HOST_PORT`. */
  port?: number;
  /**
   * Browser origins allowed to connect. Connections that send any other
   * `Origin` header are refused, so web pages cannot reach the host.
   * Clients that send no `Origin` (Node, Electron main) are always allowed.
   */
  allowedOrigins?: readonly string[];
  /** Folder with the SQL migrations. Defaults to the one next to the source. */
  migrationsFolder?: string;
  /** Builds AI models. Tests pass a fake; defaults to the real providers. */
  aiModel?: ModelFactory;
  /** Serves the workspace to agents over MCP. Off unless given. */
  mcp?: { token: string | (() => string); port?: number };
  /** How long editing must pause before a page version is saved. For tests. */
  versionPauseMs?: number;
  /**
   * Model for search by meaning. Off unless given, so tests never load or
   * download one.
   */
  embedder?: Embedder;
  /** How long after a change search by meaning catches up. For tests. */
  semanticDelayMs?: number;
  /** Tracks agent work in progress. Defaults to a new tracker. */
  runs?: Runs;
  /** The build this host runs, as `health` reports it. */
  version?: string;
  /** Starts Claude Code for agent runs. Tests pass a fake; defaults to the Agent SDK. */
  runQuery?: RunQuery;
}

export interface RunningHost {
  /** The `ws://` address clients connect to. */
  url: string;
  port: number;
  /** Where agents reach the MCP server, when it is running. */
  mcpUrl?: string;
  /** Agent work in progress; an update waits until it is idle. */
  runs: Runs;
  /** Stops accepting connections, closes open ones and closes the database. */
  close(): Promise<void>;
}

/**
 * Starts the RPC server on localhost, then opens the database and runs migrations.
 * Binding first makes the port a single-instance lock: a second host on the
 * same port fails before it touches the database.
 */
export async function startHost(options: HostOptions): Promise<RunningHost> {
  const startedAt = new Date();
  let accessKnown!: (access: AgentAccess | undefined) => void;
  /** Settles once the MCP server for agents has started or failed to. */
  const agentAccess = new Promise<AgentAccess | undefined>(
    (resolve) => (accessKnown = resolve),
  );
  const runs = options.runs ?? new Runs();
  const token = HostToken.parse(options.token);
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  const wss = await listen(options.port ?? DEFAULT_HOST_PORT, (request) =>
    isAllowed(request, token, allowedOrigins),
  );

  let database: OpenedDatabase;
  try {
    database = openDatabase(
      options.databasePath,
      options.migrationsFolder === undefined
        ? {}
        : { migrationsFolder: options.migrationsFolder },
    );
  } catch (error) {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    throw error;
  }

  const pageStore = new PageStore(
    database.db,
    options.versionPauseMs === undefined
      ? {}
      : { versionPauseMs: options.versionPauseMs },
  );
  const taskStore = new TaskStore(database.db);
  const commentStore = new CommentStore(database.db);
  const semantic =
    options.embedder &&
    new SemanticIndex(
      database.db,
      options.embedder,
      options.semanticDelayMs === undefined
        ? {}
        : { delayMs: options.semanticDelayMs },
    );
  semantic?.follow(pageStore, taskStore);
  const projectStore = new ProjectStore(database.db, pageStore, taskStore);
  const templates = new TemplateService(database.db, pageStore, taskStore);
  const daily = new DailyNotes(database.db, pageStore, taskStore, templates);
  const shortcutStore = new ShortcutStore(database.db);
  const fileStore = new FileStore(database.db);
  const linkPreviewer = new LinkPreviewer({
    db: database.db,
    files: fileStore,
  });
  const ai = new AiService({
    db: database.db,
    pages: pageStore,
    tasks: taskStore,
    semantic,
    comments: commentStore,
    ...(options.aiModel ? { model: options.aiModel } : {}),
  });
  const agentRuns = new AgentRuns({
    db: database.db,
    projects: projectStore,
    tasks: taskStore,
    tracker: runs,
    // Queued runs' worktrees live with the workspace, out of the user's
    // folders. A workspace in memory (tests) has nowhere to keep them.
    ...(options.databasePath === ':memory:'
      ? {}
      : { worktrees: join(dirname(options.databasePath), 'worktrees') }),
    // A stand-in Claude Code needs no installed program.
    ...(options.runQuery
      ? {
          query: options.runQuery,
          findClaudePath: () => Promise.resolve('claude'),
        }
      : {}),
  });
  const send = (connection: Connection, event: HostEvent) => {
    if (connection.socket.readyState === connection.socket.OPEN)
      connection.socket.send(JSON.stringify(event));
  };
  const handlers: RpcHandlers<Connection> = {
    // Waits for the MCP start, so the first reply already says whether
    // agents can reach the workspace. `startMcp` only binds a port and
    // reads a local file: keep it quick, or the app's first call waits.
    health: async () => health(startedAt, options.version, await agentAccess),
    'pages.list': () => pageStore.list(),
    'pages.create': ({ parentId, title, projectId }, connection) =>
      pageStore.create(parentId, title, connection, projectId),
    'pages.createFromTemplate': ({ template, parentId, projectId }) =>
      templates.create(template, parentId, undefined, projectId),
    'pages.setTemplate': ({ id, isTemplate }, connection) =>
      pageStore.setTemplate(id, isTemplate, connection),
    'pages.rename': ({ id, title }, connection) =>
      pageStore.rename(id, title, connection),
    'pages.move': ({ id, parentId, index, projectId }, connection) =>
      pageStore.move(id, parentId, index, connection, projectId),
    'pages.delete': ({ id }, connection) => ({
      deleted: pageStore.delete(id, connection),
    }),
    'pages.trash': () => pageStore.trash(),
    'pages.untrash': ({ id }, connection) => ({
      restored: pageStore.untrash(id, connection),
    }),
    'pages.deleteForever': ({ id }, connection) => ({
      deleted: pageStore.deleteForever(id, connection),
    }),
    'pages.emptyTrash': ({ ids }, connection) => ({
      deleted: pageStore.emptyTrash(ids, connection),
    }),
    'pages.load': ({ id }) => ({
      state: Buffer.from(pageStore.load(id)).toString('base64'),
    }),
    'pages.update': ({ id, update }, connection) => ({
      updatedAt: pageStore.applyUpdate(
        id,
        Buffer.from(update, 'base64'),
        connection,
      ),
    }),
    'pages.watch': ({ ids }, connection) => {
      connection.watching = new Set(ids);
      return { watching: connection.watching.size };
    },
    'pages.search': ({ query, limit }) => pageStore.search(query, limit),
    'search.meaning': async ({ query, limit }) =>
      semantic
        ? { hits: await semantic.search(query, limit), state: semantic.state }
        : { hits: [], state: 'off' as const },
    'pages.links': ({ id }) => pageStore.links(id),
    'pages.history': ({ id }) => pageStore.history(id),
    'pages.version': ({ id, versionId }) => ({
      state: Buffer.from(pageStore.version(id, versionId)).toString('base64'),
    }),
    'pages.restore': ({ id, versionId }, connection) => {
      const { update, updatedAt } = pageStore.restore(
        id,
        versionId,
        connection,
      );
      return { update: Buffer.from(update).toString('base64'), updatedAt };
    },
    'daily.list': () => daily.list(),
    'daily.open': ({ date, title }) => daily.open(date, title),
    'tasks.list': () => taskStore.list(),
    'tasks.create': (
      { title, status, kind, parentId, projectId },
      connection,
    ) =>
      taskStore.create(title, status, connection, {
        kind,
        parentId,
        projectId,
      }),
    'tasks.rename': ({ id, title }, connection) =>
      taskStore.rename(id, title, connection),
    'tasks.move': ({ id, status, index, subtasks }, connection) =>
      taskStore.move(id, status, index, connection, subtasks),
    'tasks.setFields': ({ id, ...fields }, connection) =>
      taskStore.setFields(id, fields, connection),
    'taskLabels.list': () => taskStore.labels(),
    'taskLabels.create': ({ name, color }, connection) =>
      taskStore.createLabel(name, color, connection),
    'taskLabels.update': ({ id, ...fields }, connection) =>
      taskStore.updateLabel(id, fields, connection),
    'taskLabels.delete': ({ id }, connection) => ({
      deleted: taskStore.deleteLabel(id, connection),
    }),
    'tasks.delete': ({ id }, connection) => ({
      deleted: taskStore.delete(id, connection),
    }),
    'tasks.load': ({ id }) => ({
      state: Buffer.from(taskStore.load(id)).toString('base64'),
    }),
    'tasks.update': ({ id, update }, connection) => ({
      updatedAt: taskStore.applyUpdate(
        id,
        Buffer.from(update, 'base64'),
        connection,
      ),
    }),
    'projects.list': () => projectStore.list(),
    'projects.create': ({ name, icon, folders }, connection) =>
      projectStore.create(name, icon, folders, connection),
    'projects.update': ({ id, ...fields }, connection) =>
      projectStore.update(id, fields, connection),
    'projects.addFolder': ({ id, path }, connection) =>
      projectStore.addFolder(id, path, connection),
    'projects.removeFolder': ({ id, path }, connection) =>
      projectStore.removeFolder(id, path, connection),
    'projects.delete': ({ id }, connection) => ({
      deleted: projectStore.delete(id, connection),
    }),
    'inbox.add': ({ text }) => addToInbox(pageStore, text),
    'shortcuts.list': () => shortcutStore.list(),
    'shortcuts.star': ({ kind, id, starred }, connection) =>
      shortcutStore.star({ kind, id }, starred, connection),
    'shortcuts.opened': ({ kind, id }, connection) =>
      shortcutStore.opened({ kind, id }, connection),
    'tasks.mentions': ({ id }) => pageStore.taskMentions(id),
    'tasks.markdown': ({ id }) => {
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, taskStore.load(id));
        const tasks = new Map(taskStore.list().map((task) => [task.id, task]));
        const titles = new Map(
          pageStore.list().map((page) => [page.id, page.title]),
        );
        return {
          markdown: toMarkdown(
            doc,
            (pageId) => titles.get(pageId),
            (taskId) => tasks.get(taskId),
          ),
        };
      } finally {
        doc.destroy();
      }
    },
    'files.upload': ({ type, data }) => ({
      id: fileStore.put(type, Buffer.from(data, 'base64')),
    }),
    'links.preview': ({ url }) => linkPreviewer.preview(url),
    'ai.providers': () => ai.providers(),
    'ai.setKey': ({ provider, key }) => ai.setKey(provider, key),
    'ai.chat': (request, connection) => {
      ai.chat(request, connection, (event) => send(connection, event));
      return { chatId: request.chatId };
    },
    'ai.cancel': ({ chatId }, connection) => ({
      cancelled: ai.cancel(chatId, connection),
    }),
    'comments.list': ({ pageId }) => commentStore.list(pageId),
    'comments.create': ({ pageId, id, quote, body }, connection) =>
      commentStore.create(pageId, id, quote, body, connection),
    'comments.reply': ({ threadId, body }, connection) =>
      commentStore.reply(threadId, body, connection),
    'comments.resolve': ({ threadId, resolved }, connection) =>
      commentStore.resolve(threadId, resolved, connection),
    'comments.delete': ({ id }, connection) => ({
      deleted: commentStore.delete(id, connection),
    }),
    'runs.list': (filter) => agentRuns.list(filter),
    'runs.get': ({ id, after }) => agentRuns.read(id, after),
    'runs.start': (params) => agentRuns.start(params),
    'runs.reply': ({ id, text }) => agentRuns.reply(id, text),
    'runs.stop': ({ id }) => agentRuns.stop(id),
    'runs.review': ({ id }) => agentRuns.review(id),
    'runs.accept': ({ id, pullRequest }) => agentRuns.accept(id, pullRequest),
    'runs.discard': ({ id }) => agentRuns.discard(id),
    'runs.queueLimit': () => ({ limit: agentRuns.queueLimit() }),
    'runs.setQueueLimit': ({ limit }) => ({
      limit: agentRuns.setQueueLimit(limit),
    }),
    'runs.answer': ({ id, requestId, allow, message }) => ({
      answered: agentRuns.answer(id, requestId, allow, message),
    }),
    'runs.watch': ({ ids }, connection) => {
      connection.watchingRuns = new Set(ids);
      return { watching: connection.watchingRuns.size };
    },
    'files.get': ({ id }) => {
      const file = fileStore.get(id);
      return {
        type: file.type,
        data: Buffer.from(file.data).toString('base64'),
      };
    },
  };
  const connections = new Set<Connection>();
  // Tell every other client about a change, so open windows stay current.
  pageStore.onChange((change) => {
    if (change.kind === 'backlinks' || change.kind === 'mentions') {
      // Every client, the one that made the link too: its other windows
      // share its connection and may show those pages' backlinks.
      const message = JSON.stringify({
        type: 'event',
        event:
          change.kind === 'backlinks'
            ? 'backlinks.changed'
            : 'taskMentions.changed',
        data: { ids: change.ids },
      } satisfies HostEvent);
      for (const connection of connections) {
        if (connection.socket.readyState === connection.socket.OPEN)
          connection.socket.send(message);
      }
      return;
    }
    if (change.kind === 'versions') {
      // Every client with the page open, the one whose edit it holds too.
      const message = JSON.stringify({
        type: 'event',
        event: 'page.versions',
        data: { id: change.id },
      } satisfies HostEvent);
      for (const connection of connections) {
        if (
          connection.watching.has(change.id) &&
          connection.socket.readyState === connection.socket.OPEN
        )
          connection.socket.send(message);
      }
      return;
    }
    const event: HostEvent =
      change.kind === 'update'
        ? {
            type: 'event',
            event: 'page.updated',
            data: {
              id: change.id,
              update: Buffer.from(change.update).toString('base64'),
              ...(isAutomated(change.origin) ? { by: 'ai' as const } : {}),
            },
          }
        : { type: 'event', event: 'pages.changed', data: {} };
    const message = JSON.stringify(event);
    for (const connection of connections) {
      if (connection === change.origin) continue;
      if (change.kind === 'update' && !connection.watching.has(change.id))
        continue;
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  // Every client keeps the task list current; there are few enough tasks
  // and description edits that no watch list is needed yet.
  taskStore.onChange((change) => {
    const event: HostEvent =
      change.kind === 'description'
        ? {
            type: 'event',
            event: 'task.updated',
            data: {
              id: change.id,
              update: Buffer.from(change.update).toString('base64'),
              ...(isAutomated(change.origin) ? { by: 'ai' as const } : {}),
            },
          }
        : { type: 'event', event: 'tasks.changed', data: {} };
    const message = JSON.stringify(event);
    for (const connection of connections) {
      if (connection === change.origin) continue;
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  projectStore.onChange(({ origin }) => {
    const message = JSON.stringify({
      type: 'event',
      event: 'projects.changed',
      data: {},
    } satisfies HostEvent);
    for (const connection of connections) {
      if (connection === origin) continue;
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  // Every client, the one that made the change too: its other windows share
  // its connection and may show the same page.
  commentStore.onChange(({ pageId }) => {
    const message = JSON.stringify({
      type: 'event',
      event: 'comments.changed',
      data: { pageId },
    } satisfies HostEvent);
    for (const connection of connections) {
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  // Run changes go to every client, the one that asked too, since runs
  // change on their own and its other windows share its connection. Events
  // within a run only go to clients that follow it.
  agentRuns.onChange((change) => {
    const message = JSON.stringify(
      (change.kind === 'run'
        ? { type: 'event', event: 'runs.changed', data: { run: change.run } }
        : {
            type: 'event',
            event: 'run.events',
            data: {
              runId: change.runId,
              events: change.events,
              files: change.files,
            },
          }) satisfies HostEvent,
    );
    for (const connection of connections) {
      if (
        change.kind === 'events' &&
        !connection.watchingRuns.has(change.runId)
      )
        continue;
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  shortcutStore.onChange(({ origin }) => {
    const message = JSON.stringify({
      type: 'event',
      event: 'shortcuts.changed',
      data: {},
    } satisfies HostEvent);
    for (const connection of connections) {
      if (connection === origin) continue;
      if (connection.socket.readyState === connection.socket.OPEN)
        connection.socket.send(message);
    }
  });
  const pending = new Set<Promise<void>>();

  wss.on('error', (error) => console.error('[host] server error', error));
  wss.on('connection', (socket: WebSocket) => {
    const connection: Connection = {
      socket,
      watching: new Set(),
      watchingRuns: new Set(),
    };
    connections.add(connection);
    socket.on('close', () => {
      connections.delete(connection);
      ai.cancelAll(connection);
    });
    socket.on('error', (error) =>
      console.warn('[host] connection error', error.message),
    );
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, 'Binary messages are not supported');
        return;
      }
      const call = handleRpcMessage(data.toString(), handlers, connection).then(
        (response) => {
          if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(response));
          }
        },
      );
      pending.add(call);
      void call.finally(() => pending.delete(call));
    });
  });

  // Started once the app's own connections are handled, so a slow or
  // failing MCP start never leaves the socket without handlers.
  let mcp: RunningMcp | undefined;
  let access: AgentAccess | undefined;
  if (options.mcp) {
    try {
      mcp = await startMcp({
        pages: pageStore,
        tasks: taskStore,
        comments: commentStore,
        projects: projectStore,
        semantic,
        runs,
        ...options.mcp,
      });
      access = { status: 'on', url: mcp.url };
    } catch (error) {
      // Agents lose access, but the app itself keeps working. The app says
      // why through `health`: a warning here is invisible in a packaged app.
      const reason = agentAccessProblem(
        error,
        options.mcp.port ?? DEFAULT_MCP_PORT,
      );
      access = { status: 'off', reason };
      console.warn(`[host] MCP server not started: ${reason}`);
    }
  }
  accessKnown(access);

  // Pages in the trash for more than TRASH_DAYS go for good: now, and hourly
  // while the host runs.
  const purgeTrash = () => {
    try {
      pageStore.purgeExpired();
    } catch (error) {
      console.error('[host] emptying old trash failed', error);
    }
  };
  purgeTrash();
  const purgeTimer = setInterval(purgeTrash, TRASH_PURGE_INTERVAL_MS);
  purgeTimer.unref();

  const port = (wss.address() as AddressInfo).port;
  let closing: Promise<void> | undefined;

  return {
    url: `ws://127.0.0.1:${port}`,
    port,
    ...(mcp ? { mcpUrl: mcp.url } : {}),
    runs,
    close() {
      closing ??= (async () => {
        clearInterval(purgeTimer);
        await mcp?.close();
        // Working runs become interrupted; a reply resumes them later.
        await agentRuns.close();
        for (const client of wss.clients) {
          client.close(1001, 'Host shutting down');
        }
        const timer = setTimeout(() => {
          for (const client of wss.clients) client.terminate();
        }, SHUTDOWN_GRACE_MS);
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        clearTimeout(timer);
        let graceTimer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled(pending),
          new Promise((resolve) => {
            graceTimer = setTimeout(resolve, SHUTDOWN_GRACE_MS);
          }),
        ]);
        clearTimeout(graceTimer);
        // Edits still waiting for a pause become versions before the end.
        pageStore.flushHistory();
        await semantic?.close();
        // Calls still running after the grace period will see a closed database.
        database.close();
      })();
      return closing;
    },
  };
}

/** A connection must come from an allowed origin (or none) and carry the token. */
function isAllowed(
  request: IncomingMessage,
  token: string,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const origin = request.headers.origin;
  if (origin !== undefined && !allowedOrigins.has(origin)) return false;
  const offered = (request.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map((protocol) => protocol.trim());
  return (
    offered.includes(RPC_SUBPROTOCOL) &&
    tokensMatch(tokenFromSubprotocols(offered), token)
  );
}

function listen(
  port: number,
  allow: (request: IncomingMessage) => boolean,
): Promise<WebSocketServer> {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port,
      maxPayload: MAX_MESSAGE_BYTES,
      verifyClient: ({ req }: { req: IncomingMessage }, done) =>
        allow(req) ? done(true) : done(false, 401, 'Unauthorized'),
      // Answer with the RPC protocol, never echo the token back.
      handleProtocols: (protocols) =>
        protocols.has(RPC_SUBPROTOCOL) ? RPC_SUBPROTOCOL : false,
    });
    wss.once('listening', () => {
      wss.off('error', reject);
      resolve(wss);
    });
    wss.once('error', reject);
  });
}
