import type { RpcMethodName } from '@ariadne/contracts';
import { join } from 'node:path';
import type { HostContext, HostFeature } from '../host-feature.ts';
import type { RpcHandlers } from '../rpc.ts';
import { findProgram } from '../git.ts';
import { makePlanTasks } from './plan-tasks.ts';
import { RunSearch } from './records/search.ts';
import { AgentRuns } from './runs.ts';

type RunMethod = Extract<RpcMethodName, `runs.${string}`>;

/**
 * Claude Code, Codex and ACP runs in the user's project folders. Also
 * hands out the runs themselves, for features that start them.
 */
export function runFeature({
  db,
  workspace,
  clients,
  tracker,
  agentKeys,
  claude,
  dataFolder,
}: HostContext): HostFeature<Exclude<RunMethod, 'runs.attention'>> & {
  agentRuns: AgentRuns;
} {
  // Found at start, so a run's credential helper names `gh` by its path:
  // an app opened from a desktop may not have it on PATH.
  void findProgram('gh');
  const agentRuns = new AgentRuns({
    db,
    projects: workspace.projects,
    tasks: workspace.tasks,
    tracker,
    // Queued runs' worktrees live with the workspace, out of the user's
    // folders. A workspace in memory (tests) has nowhere to keep them.
    ...(dataFolder === undefined
      ? {}
      : { worktrees: join(dataFolder, 'worktrees') }),
    connections: workspace.connections,
    identities: workspace.identities,
    dataFolder,
    agentKeys,
    usage: workspace.usage,
    instructions: (projectId) => workspace.instructions.forRun(projectId),
    memories: (projectId) => workspace.projectMemory.forPrompt(projectId),
    sharedFolders: workspace.sharedFolders,
    ...claude,
  });
  // Run changes go to every client, the one that asked too, since runs
  // change on their own and its other windows share its connection. Events
  // within a run only go to clients that follow it.
  agentRuns.onChange((change) => {
    if (change.kind === 'run') {
      clients.broadcast({
        type: 'event',
        event: 'runs.changed',
        data: { run: change.run },
      });
      return;
    }
    clients.broadcast(
      {
        type: 'event',
        event: 'run.events',
        data: {
          runId: change.runId,
          events: change.events,
          files: change.files,
        },
      },
      (connection) => connection.watchingRuns.has(change.runId),
    );
  });
  const search = new RunSearch(db);
  return {
    agentRuns,
    handlers: {
      ...runHandlers(agentRuns),
      'runs.setCopyDays': ({ days }) => {
        const data = { days: agentRuns.copies.setDays(days) };
        clients.broadcast({
          type: 'event',
          event: 'runs.copyDaysChanged',
          data,
        });
        return data;
      },
      'runs.search': (params) => search.search(params),
      'runs.makeTasks': (params, connection) => ({
        tasks: makePlanTasks(
          { db, runs: agentRuns, tasks: workspace.tasks },
          params,
          connection,
        ),
      }),
      'runs.watch': ({ ids }, connection) => {
        connection.watchingRuns = new Set(ids);
        return { watching: connection.watchingRuns.size };
      },
    },
    // Working runs become interrupted; a reply resumes them later.
    close: () => agentRuns.close(),
    agentTools: {
      runSearch: {
        search: (params) => search.search(params),
        copies: agentRuns.copies,
      },
    },
  };
}

/**
 * `runs.watch` keeps state on the connection, `runs.search` reads the
 * index and `runs.makeTasks` makes tasks, so `runFeature` answers them.
 * `runs.attention` follows Needs you, which answers it.
 */
type RunStoreMethod = Exclude<
  RunMethod,
  | 'runs.setCopyDays'
  | 'runs.watch'
  | 'runs.search'
  | 'runs.makeTasks'
  | 'runs.attention'
>;

/** The `runs.*` RPC methods: thin adapters over agent runs. */
function runHandlers<C>(
  agentRuns: AgentRuns,
): Pick<RpcHandlers<C>, RunStoreMethod> {
  return {
    'runs.list': (filter) => agentRuns.list(filter),
    'runs.get': ({ id, after, before }) => agentRuns.read(id, after, before),
    'runs.models': async ({ harness }) => ({
      models: await agentRuns.models(harness),
    }),
    'runs.start': (params) => agentRuns.start(params),
    'runs.cloudReadiness': ({ projectId, folder }) =>
      agentRuns.cloudReadiness(projectId, folder),
    'runs.pushForCloud': ({ projectId, folder }) =>
      agentRuns.pushForCloud(projectId, folder),
    'runs.reply': ({ id, text }) => agentRuns.reply(id, text),
    'runs.sendInstructions': ({ id }) => agentRuns.sendInstructions(id),
    'runs.dismissInstructions': ({ id, digest }) =>
      agentRuns.dismissInstructions(id, digest),
    'runs.stop': ({ id }) => agentRuns.stop(id),
    'runs.workingCopies': (params) => agentRuns.copies.list(params),
    'runs.removeCopy': async ({ id, confirmLocal }) => {
      await agentRuns.copies.remove(id, confirmLocal ? 'local' : 'clean');
      return { removed: id };
    },
    'runs.review': ({ id }) => agentRuns.review(id),
    'runs.accept': ({ id, pullRequest }) => agentRuns.accept(id, pullRequest),
    'runs.discard': ({ id }) => agentRuns.discard(id),
    'runs.keep': ({ id }) => agentRuns.keep(id),
    'runs.queueLimit': () => ({ limit: agentRuns.queueLimit() }),
    'runs.setQueueLimit': ({ limit }) => ({
      limit: agentRuns.setQueueLimit(limit),
    }),
    'runs.answer': ({ id, requestId, allow, message }) => ({
      answered: agentRuns.answer(id, requestId, allow, message),
    }),
  };
}
