import { PROVIDERS, type ClaudeSignIn, type Project } from '@ariadne/contracts';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';

/**
 * The first-start guide's steps and when each is done, worked out from what
 * the guide learned about the workspace. Pure, so tests need no window.
 */

/** What the guide knows; undefined while it is still asking. */
export interface SetupFacts {
  projects: readonly Project[] | undefined;
  signIn: ClaudeSignIn | undefined;
  /** Whether a provider has a key or the local server lists a model. */
  provider: boolean | undefined;
  /** Whether anything was ever saved through quick capture. */
  captured: boolean;
  /** The quick capture hotkey, to name it in the step. */
  shortcut: CaptureShortcutState | undefined;
}

export type SetupAction =
  'projects' | 'checkSignIn' | 'installClaude' | 'provider' | 'capture';

export interface SetupStep {
  id: 'project' | 'folder' | 'claude' | 'provider' | 'capture';
  title: string;
  /** Undefined while the guide is still asking. */
  done: boolean | undefined;
  /** One sentence on why, or on what to do next. */
  detail: string;
  /** The button that helps with it; none once it is done. */
  action?: { label: string; does: SetupAction };
}

/** Where Claude Code's install steps are. */
export const CLAUDE_SETUP_URL = 'https://code.claude.com/docs/en/setup';

const SIGN_IN_TEXT: Record<ClaudeSignIn, string> = {
  signedIn: 'Signed in with your Claude subscription.',
  signedOut:
    'Run `claude auth login` in a terminal, then come back here. Agent runs and the assistant use your Claude subscription.',
  apiKey:
    'Claude Code would use an API key, which agent runs refuse. Run `claude auth login` to use your Claude subscription.',
  notInstalled:
    'Claude Code is not installed. Install it, then run `claude auth login` in a terminal.',
  unknown:
    'Ariadne could not tell whether Claude Code is signed in. Update Claude Code, then check again.',
};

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

function claudeStep(signIn: ClaudeSignIn | undefined): SetupStep {
  const step: SetupStep = {
    id: 'claude',
    title: 'Sign in to Claude Code',
    done: signIn && signIn === 'signedIn',
    detail: signIn ? SIGN_IN_TEXT[signIn] : 'Checking…',
  };
  if (signIn === 'notInstalled')
    step.action = { label: 'How to install', does: 'installClaude' };
  else if (signIn && signIn !== 'signedIn')
    step.action = { label: 'Check again', does: 'checkSignIn' };
  return step;
}

/** The providers that take a key, as words: `Anthropic, OpenAI or Google`. */
function keyProviders(): string {
  const labels = PROVIDERS.filter((p) => p.id !== 'local').map((p) => p.label);
  const last = labels.pop();
  return labels.length ? `${labels.join(', ')} or ${last}` : (last ?? '');
}

function captureDetail(shortcut: CaptureShortcutState | undefined): string {
  if (shortcut?.status === 'on')
    return `Press ${shortcut.label} anywhere to jot down a note or a task.`;
  return 'Jot down a note or a task without leaving what you are doing. Pick a shortcut for it in Settings.';
}

/** The guide's steps, in the order a new workspace takes them. */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  return [
    ...projectSteps(facts.projects),
    claudeStep(facts.signIn),
    {
      id: 'provider',
      title: 'Choose an AI provider',
      done: facts.provider,
      detail: `Add an API key for ${keyProviders()}, or a local model server, in Settings. Mail and projects use it.`,
      ...(facts.provider
        ? {}
        : { action: { label: 'Open Settings', does: 'provider' } }),
    },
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
