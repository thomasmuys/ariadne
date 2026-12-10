import { z } from 'zod';

/**
 * Installing and updating the AI tools Ariadne drives, from Settings ›
 * AI › Connections. Ariadne only runs each company's own, official method
 * (its installer script, or its npm package), says what will run first,
 * and never asks for admin rights: a method that needs them is shown as
 * steps for a terminal instead.
 *
 * Antigravity CLI is left out until Ariadne has checked it on the real CLI
 * (issue #671); its row keeps a link to its install page.
 */
export const InstallTool = z.enum(['claude', 'codex', 'gemini']);
export type InstallTool = z.infer<typeof InstallTool>;

/** Whether the tool is put on the computer, or moved to its newest version. */
export const InstallAction = z.enum(['install', 'update']);
export type InstallAction = z.infer<typeof InstallAction>;

/** Longest text an install reports in one field. */
export const MAX_INSTALL_TEXT_CHARS = 1000;
/** Most of the tool's own output an install result keeps: its end. */
export const MAX_INSTALL_LOG_CHARS = 32_000;

const InstallText = z.string().max(MAX_INSTALL_TEXT_CHARS);

/**
 * What installing or updating a tool would do here, for the user to agree
 * to before anything runs:
 * - `how`: the method, in words (`its own installer, from OpenAI`).
 * - `command`: what Ariadne will run; null when it can't run it here.
 * - `where`: where the tool will go, in words.
 * - `blocked`: why Ariadne can't run it here (it needs admin rights, or a
 *   program that is missing), with `manual` to run in a terminal instead.
 * - `manual`: the same step as a command to run yourself.
 */
export const InstallPlan = z.object({
  tool: InstallTool,
  action: InstallAction,
  how: InstallText,
  command: InstallText.nullable(),
  where: InstallText.nullable(),
  blocked: InstallText.nullable(),
  manual: InstallText,
});
export type InstallPlan = z.infer<typeof InstallPlan>;

/**
 * How an install ended: whether it worked, what to tell the user, the
 * version now found (null when none is), and the end of what the
 * installer printed, for when it failed.
 */
export const InstallResult = z.object({
  ok: z.boolean(),
  text: InstallText,
  version: z.string().max(100).nullable(),
  log: z.string().max(MAX_INSTALL_LOG_CHARS),
});
export type InstallResult = z.infer<typeof InstallResult>;

const InstallParams = z.object({ tool: InstallTool, action: InstallAction });

export const ToolInstallMethods = {
  /** What installing or updating a tool would run here. Runs nothing. */
  'connections.installPlan': {
    params: InstallParams,
    result: InstallPlan,
  },
  /**
   * Starts installing or updating a tool the way `connections.installPlan`
   * says, and answers with that plan at once; the installer's output and
   * its result come as events, since it can take minutes. Refused while
   * the same tool is being installed, and when the plan is blocked.
   */
  'connections.install': {
    params: InstallParams,
    result: InstallPlan,
  },
} as const;

/** Most text one output event carries. */
export const MAX_INSTALL_OUTPUT_CHARS = 4000;

/** Events the host pushes while a tool installs. */
export const ToolInstallEvents = [
  /** Lines the installer printed, cleaned of terminal codes. */
  z.object({
    type: z.literal('event'),
    event: z.literal('connections.installOutput'),
    data: z.object({
      tool: InstallTool,
      text: z.string().max(MAX_INSTALL_OUTPUT_CHARS),
    }),
  }),
  /** An install or update ended: how it went. */
  z.object({
    type: z.literal('event'),
    event: z.literal('connections.installDone'),
    data: z.object({ tool: InstallTool, result: InstallResult }),
  }),
] as const;
