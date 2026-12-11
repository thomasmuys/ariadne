import type {
  ConnectionFix,
  ConnectionStatus,
  Project,
} from '@ariadne/contracts';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import { ASSISTANT_CONNECTIONS } from '../connection-checks.ts';
import { nameOf } from '../connection-names.ts';
import { statusWords } from '../connection-state.ts';

/**
 * The first-start guide's steps and when each is done, worked out from what
 * the guide learned about the workspace. Pure, so tests need no window.
 */

/** What the guide knows; undefined while it is still asking. */
export interface SetupFacts {
  projects: readonly Project[] | undefined;
  /**
   * What checking every AI connection found, as Settings shows it;
   * `failed` when the host could not check.
   */
  connections: readonly ConnectionStatus[] | 'failed' | undefined;
  /** Whether anything was ever saved through quick capture. */
  captured: boolean;
  /** The quick capture hotkey, to name it in the step. */
  shortcut: CaptureShortcutState | undefined;
}

export type SetupAction = 'projects' | 'checkAi' | 'install' | 'capture';

export interface SetupStep {
  id: 'project' | 'folder' | 'ai' | 'capture';
  title: string;
  /** Undefined while the guide is still asking. */
  done: boolean | undefined;
  /** One sentence on why, or on what to do next. */
  detail: string;
  /** The button that helps with it; none once it is done. */
  action?: { label: string; does: SetupAction; url?: string };
}

/**
 * The user's own projects: without the sample's, and unknown until it is
 * known which project that is.
 */
function ownProjects(
  projects: readonly Project[] | undefined,
  sampleProject: string | null | undefined,
): readonly Project[] | undefined {
  if (sampleProject === undefined) return undefined;
  return projects?.filter((project) => project.id !== sampleProject);
}

function projectSteps(projects: readonly Project[] | undefined): SetupStep[] {
  const hasProject = projects && projects.length > 0;
  const hasFolder = projects?.some((p) => p.folders.length > 0);
  const open = { label: 'Open Projects', does: 'projects' } as const;
  return [
    {
      id: 'project',
      title: 'Create a project',
      done: projects && hasProject,
      detail: 'A project keeps the pages, tasks and agent runs of one goal.',
      ...(hasProject ? {} : { action: open }),
    },
    {
      id: 'folder',
      title: 'Link a folder',
      done: projects && hasFolder,
      detail:
        "Agent runs work in a project's folder, such as a code repository.",
      ...(hasFolder ? {} : { action: open }),
    },
  ];
}

/** The statuses of the connections the assistant uses, in its order. */
function assistantStatuses(
  connections: readonly ConnectionStatus[],
): ConnectionStatus[] {
  return ASSISTANT_CONNECTIONS.flatMap(
    (id) => connections.find((status) => status.id === id) ?? [],
  );
}

/** The AI connections the assistant uses that are ready, in its order. */
function readyConnections(
  connections: readonly ConnectionStatus[],
): ConnectionStatus[] {
  return assistantStatuses(connections).filter(
    (status) => statusWords(status).state === 'ready',
  );
}

/** Whether the AI step is done: any connection the assistant uses is ready. */
export function aiReady(connections: SetupFacts['connections']): boolean {
  return Array.isArray(connections) && readyConnections(connections).length > 0;
}

/**
 * The connection the step suggests when none is ready: the first one the
 * assistant uses that is installed but needs attention, else Claude Code.
 */
function suggested(
  connections: readonly ConnectionStatus[],
): ConnectionStatus | undefined {
  const used = assistantStatuses(connections);
  return (
    used.find((status) => statusWords(status).state === 'attention') ??
    used.find((status) => status.id === 'claude')
  );
}

/** What to do about a problem, from the fixes Settings offers too. */
function fixText(fixes: readonly ConnectionFix[]): string {
  if (fixes.some((fix) => fix.kind === 'signIn'))
    return 'Sign in to it in Settings, then check again.';
  const commands = fixes.flatMap((fix) =>
    fix.kind === 'command' ? `\`${fix.command}\`` : [],
  );
  if (commands.length > 0)
    return `Run ${commands.join(', then ')} in a terminal, then check again.`;
  if (fixes.some((fix) => fix.kind === 'install'))
    return 'Install it, or set up another AI tool in Settings.';
  return 'Fix it in Settings, then check again.';
}

const CHECK_AGAIN = { label: 'Check again', does: 'checkAi' } as const;

function aiStep(connections: SetupFacts['connections']): SetupStep {
  const step = { id: 'ai', title: 'Connect an AI tool' } as const;
  if (connections === undefined)
    return { ...step, done: undefined, detail: 'Checking…' };
  if (connections === 'failed')
    return {
      ...step,
      done: false,
      detail: 'Ariadne could not check your AI tools. Check again in a moment.',
      action: CHECK_AGAIN,
    };
  const [ready] = readyConnections(connections);
  if (ready)
    return {
      ...step,
      done: true,
      detail: `The assistant can answer through ${nameOf(ready.id)}.`,
    };
  const pick = suggested(connections);
  const install = pick?.fixes.find((fix) => fix.kind === 'install');
  return {
    ...step,
    done: false,
    detail: pick?.problem
      ? `${pick.problem} ${fixText(pick.fixes)}`
      : 'Set up Claude Code, Codex or Gemini CLI in Settings, then check again.',
    action: install
      ? { label: 'How to install', does: 'install', url: install.url }
      : CHECK_AGAIN,
  };
}

function captureDetail(shortcut: CaptureShortcutState | undefined): string {
  if (shortcut?.status === 'on')
    return `Press ${shortcut.label} anywhere to jot down a note or a task.`;
  return 'Jot down a note or a task without leaving what you are doing. Pick a shortcut for it in Settings.';
}

/**
 * The guide's steps, in the order a new workspace takes them. The sample
 * content's project (`sampleProject`, undefined while asking) is not one
 * the user made.
 */
export function setupSteps(
  facts: SetupFacts,
  sampleProject: string | null | undefined,
): SetupStep[] {
  return [
    ...projectSteps(ownProjects(facts.projects, sampleProject)),
    aiStep(facts.connections),
    {
      id: 'capture',
      title: 'Try quick capture',
      done: facts.captured,
      detail: captureDetail(facts.shortcut),
      ...(facts.captured
        ? {}
        : { action: { label: 'Open quick capture', does: 'capture' } }),
    },
  ];
}

/** How far the guide is: steps done, and whether every answer is in. */
export function setupProgress(steps: readonly SetupStep[]): {
  done: number;
  known: boolean;
} {
  return {
    done: steps.filter((step) => step.done).length,
    known: steps.every((step) => step.done !== undefined),
  };
}
