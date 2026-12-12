import type { AssistantChoice, ReplyToolsUsed, Told } from '@ariadne/contracts';
import type { InstructionsPrompt } from '../project-context/instructions.ts';
import type { MemoriesPrompt } from '../project-context/memory.ts';
import type { RepositoryPrompt } from '../project-context/repositories.ts';
import { MAX_CALLS } from './reply-tools.ts';
import { answerWith } from './answer-with.ts';
import type { Picture } from './attachments.ts';
import { recordChanges, type NewChange } from './changes.ts';
import { refuseTools } from './connection-test.ts';
import type { ConversationDeps } from './deps.ts';
import { addMemoryTool, type SuggestedFact } from './memory-tool.ts';
import { systemPrompt, type ReplyProject } from './prompt.ts';
import type { Reply } from './reply.ts';
import { recordReplyUsage, type ReplySpender } from './reply-usage.ts';
import { refOf, toolStep, type ToolCall } from './tools.ts';

export interface WorkspaceReplyRequest {
  abort: AbortController;
  prompt: string;
  /** Pictures that go with the prompt, for a model that can see them. */
  pictures: Picture[];
  ai: AssistantChoice;
  /** Where its changes go; left out for a connection test. */
  changes?: NewChange[];
  /** Where facts it suggests go; left out for a connection test. */
  suggested?: SuggestedFact[];
  /** Who its tokens are counted for. */
  spender: ReplySpender;
  /** The project its conversation is in, which it is told about. */
  project?: ReplyProject | undefined;
  /** Words or a step so far, for whoever watches the reply. */
  progress: (update: { text: string } | { step: string }) => void;
}

/**
 * One reply from Claude Code, Codex, an ACP agent or a provider, with the
 * same tools: changes they make go to `changes`, facts they suggest to
 * `suggested`, and the tokens it spent to the usage store.
 */
export async function replyWithTools(
  deps: ConversationDeps,
  request: WorkspaceReplyRequest,
): Promise<Reply> {
  const { abort, prompt, pictures, ai, changes, suggested, progress } = request;
  if (abort.signal.aborted) return { text: '', reads: [], error: undefined };
  const { pages, tasks } = deps;
  // A connection test keeps nothing: no memory sent, and every tool
  // refused, since nothing would show or undo what it changed.
  const testing = changes === undefined;
  // Kept as versions now, so they are the ones the reply got.
  const memories: MemoriesPrompt = testing
    ? { personal: undefined, project: undefined }
    : deps.projectMemory.forPrompt(request.project?.id ?? null);
  const { instructions, repositoryFiles } = await projectRules(
    deps,
    testing ? undefined : request.project,
  );
  const server = deps.tools(
    testing
      ? refuseTools
      : recordChanges(deps, (change) => changes.push(change)),
  );
  if (suggested)
    addMemoryTool(server, suggested, {
      inProject: request.project !== undefined,
    });
  const tools: ReplyToolsUsed = [];
  let newGroup = false;
  const result = await answerWith(deps, ai, {
    server,
    system: systemPrompt(deps.now(), {
      memory: memories.personal?.text,
      projectMemory: memories.project?.text,
      project: request.project,
      instructions: instructions?.text,
      repositoryFiles: repositoryFiles?.text,
    }),
    // Guarded even when left out of the prompt, or still empty.
    memoryPageIds: deps.projectMemory.guarded(request.project?.id ?? null),
    prompt,
    pictures,
    abort,
    refOf: (call: ToolCall) =>
      refOf({ pages: () => pages.list(), tasks: () => tasks.list() }, call),
    onText(text) {
      if (tools.length && text.trim()) newGroup = true;
      progress({ text });
    },
    onTool(call, failed) {
      if (tools.length >= MAX_CALLS) return;
      const label = (toolStep(call) ?? call.name).slice(0, 200);
      tools.push({ label, failed, newGroup });
      newGroup = false;
    },
    onStep: (step: string) => progress({ step }),
  });
  // Spent even when the conversation was deleted meanwhile.
  recordReplyUsage(deps.usage, result, { ai, ...request.spender });
  if (testing) return result;
  return {
    ...result,
    tools,
    told: toldOf(deps.now(), { instructions, repositoryFiles }, memories),
  };
}

/** What a reply was told, to show under it. */
function toldOf(
  now: Date,
  { instructions, repositoryFiles }: ProjectRules,
  memories: MemoriesPrompt,
): Told {
  return {
    at: now.toISOString(),
    instructions: instructions?.told ?? null,
    memory: memories.personal?.told ?? null,
    projectMemory: memories.project?.told ?? null,
    files: repositoryFiles?.files ?? [],
    ...(repositoryFiles?.leftOut.length
      ? { leftOut: repositoryFiles.leftOut }
      : {}),
  };
}

/** The rules a reply in a project follows. */
interface ProjectRules {
  instructions: InstructionsPrompt | undefined;
  repositoryFiles: RepositoryPrompt | undefined;
}

/**
 * The rules a reply in `project` follows: its Instructions page and its
 * followed repositories' own files, read afresh for each reply so editing
 * a file changes the next one. None outside a project.
 */
async function projectRules(
  deps: ConversationDeps,
  project: ReplyProject | undefined,
): Promise<ProjectRules> {
  if (!project) return { instructions: undefined, repositoryFiles: undefined };
  return {
    instructions: deps.instructions.forChat(project.id),
    repositoryFiles: await deps.repositories.forChat(project.id),
  };
}
