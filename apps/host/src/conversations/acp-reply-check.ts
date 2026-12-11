import { pathToFileURL } from 'node:url';
import type { AcpStart } from '../acp/acp-access.ts';
import { ANTIGRAVITY_CLI, COPILOT_CLI, GEMINI_CLI } from '../acp/acp-agents.ts';
import { spawnAgent, type SpawnAgent } from '../acp/acp-program.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { Conversations } from './conversations.ts';

/**
 * Checks the assistant through an installed ACP agent end to end, on a
 * workspace of its own in memory: it asks one short question that lists
 * pages and adds a task, undoes the task, and reports every message both
 * ways. It uses the agent's own sign-in, so it costs one small question on
 * the user's subscription. Run it on a computer where the agent is
 * installed and signed in:
 *
 *   node apps/host/src/conversations/acp-reply-check.ts antigravity
 *
 * (Node 22 before 22.18 needs `--experimental-strip-types`.)
 */

const AGENTS = {
  gemini: GEMINI_CLI,
  antigravity: ANTIGRAVITY_CLI,
  copilot: COPILOT_CLI,
};

/** How much of a line the report keeps. */
const MAX_LINE_CHARS = 2_000;
/** How many lines the report keeps; the agent's output is untrusted. */
const MAX_LINES = 300;

const CONVERSATION = '0c7d2b9e-5f41-4c3a-8e1d-6a2b9f0e7c11';

export interface AcpReplyReport {
  agent: string;
  reply: { text: string; error: string | null; changes: string[] };
  /** The tasks after the reply, then after undoing its changes. */
  tasks: { after: string[]; undone: string[] };
  /** Every line both ways: `>` to the agent, `<` from it. */
  lines: string[];
}

/** Asks one question through `agent` and reports what happened. */
export async function checkAcpReply(
  agent: keyof typeof AGENTS,
  start: AcpStart = {},
): Promise<AcpReplyReport> {
  const lines: string[] = [];
  const keep = (line: string) => {
    if (lines.length < MAX_LINES) lines.push(line.slice(0, MAX_LINE_CHARS));
  };
  const spawn = start.spawn ?? spawnAgent;
  const recording: SpawnAgent = (program, options) => {
    keep(`$ ${[program.command, ...program.args].join(' ')}`);
    const channel = spawn(program, options);
    return {
      ...channel,
      exited: channel.exited,
      write: (line) => {
        keep(`> ${line}`);
        channel.write(line);
      },
      onLine: (listener) =>
        channel.onLine((line) => {
          keep(`< ${line}`);
          listener(line);
        }),
    };
  };
  const database = openDatabase(':memory:');
  const { db } = database;
  const pages = new PageStore(db);
  const tasks = new TaskStore(db);
  const artifacts = new ArtifactStore(db);
  const comments = new CommentStore(db);
  pages.create(null, 'Checking the assistant');
  const conversations = new Conversations({
    db,
    pages,
    tasks,
    artifacts,
    comments,
    memory: new Memory({ db, pages, tasks }),
    tools: (around) =>
      workspaceServer({
        pages,
        tasks,
        artifacts,
        comments,
        around,
        actor: { kind: 'assistant' },
      }),
    ai: { reply: () => Promise.reject(new Error('Not used by the check')) },
    findClaudePath: () => Promise.resolve(undefined),
    acp: { ...start, spawn: recording },
  });
  try {
    const { name } = AGENTS[agent];
    const replied = new Promise<{
      text: string;
      error: string | null;
      changes: { id: number; kind: string }[];
    }>((resolve) =>
      conversations.onChange((change) => {
        if (change.kind === 'message' && change.message.role === 'assistant')
          resolve(change.message);
      }),
    );
    conversations.send(
      CONVERSATION,
      `Use the list_pages tool to list my pages, then use the create_task tool to add a task titled "Hello from ${name}". Then say in one sentence what you did.`,
      { ai: { provider: agent } },
    );
    const message = await replied;
    const after = tasks.list().map((task) => task.title);
    for (const change of message.changes) await conversations.undo(change.id);
    return {
      agent: name,
      reply: {
        text: message.text,
        error: message.error,
        changes: message.changes.map((change) => change.kind),
      },
      tasks: { after, undone: tasks.list().map((task) => task.title) },
      lines,
    };
  } finally {
    await conversations.close();
    database.close();
  }
}

async function main(argv: string[]): Promise<void> {
  const agent = argv[0];
  if (agent !== 'gemini' && agent !== 'antigravity' && agent !== 'copilot') {
    console.error(
      'Usage: node acp-reply-check.ts <gemini|antigravity|copilot>',
    );
    process.exitCode = 2;
    return;
  }
  console.log(JSON.stringify(await checkAcpReply(agent), null, 2));
}

// Run as a program (Node before 24 has no `import.meta.main`).
const script = process.argv[1];
if (script && import.meta.url === pathToFileURL(script).href)
  await main(process.argv.slice(2));
