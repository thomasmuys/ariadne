import {
  CONNECTION_DEFAULT_NAMES,
  MAX_INSTALL_OUTPUT_CHARS,
  MAX_INSTALL_TEXT_CHARS,
  type InstallAction,
  type InstallPlan,
  type InstallResult,
  type InstallTool,
} from '@ariadne/contracts';
import { RpcError } from '../rpc.ts';
import { planInstall, type InstallProbe } from './install-plan.ts';
import type { InstallRun, RunOptions } from './install-run.ts';
import type { InstallCommand } from './install-plan.ts';

/**
 * Installing and updating AI tools: one at a time per tool, telling every
 * client what the installer prints, and reporting the version found after.
 */

/** What the installer is built from. Tests pass stand-ins. */
export interface InstallerParts {
  probe: InstallProbe;
  run: (install: InstallCommand, options: RunOptions) => Promise<InstallRun>;
  /** The version of the tool now installed, if Ariadne finds it. */
  version: (tool: InstallTool) => Promise<string | undefined>;
  /** Tells every client a piece of what a tool's installer printed. */
  output: (tool: InstallTool, text: string) => void;
  /** Tells every client how an install ended. */
  done: (tool: InstallTool, result: InstallResult) => void;
  env: Record<string, string | undefined>;
  timeoutMs?: number;
}

export class ToolInstaller {
  readonly #parts: InstallerParts;
  readonly #busy = new Set<InstallTool>();
  readonly #closing = new AbortController();

  constructor(parts: InstallerParts) {
    this.#parts = parts;
  }

  /** What installing or updating `tool` would run here. */
  async plan(tool: InstallTool, action: InstallAction): Promise<InstallPlan> {
    return (await planInstall(this.#parts.probe, tool, action)).plan;
  }

  /**
   * Starts installing or updating `tool` and answers with its plan once it
   * runs; `finished` settles with how it went, which clients also hear.
   */
  async start(
    tool: InstallTool,
    action: InstallAction,
  ): Promise<{ plan: InstallPlan; finished: Promise<InstallResult> }> {
    const name = CONNECTION_DEFAULT_NAMES[tool];
    if (this.#busy.has(tool))
      throw new RpcError('bad_request', `${name} is already being installed.`);
    this.#busy.add(tool);
    let planned;
    try {
      planned = await planInstall(this.#parts.probe, tool, action);
    } catch (error) {
      this.#busy.delete(tool);
      throw error;
    }
    const { plan, run } = planned;
    if (!run) {
      this.#busy.delete(tool);
      throw new RpcError('bad_request', plan.blocked ?? '');
    }
    const finished = this.#install(plan, run).finally(() =>
      this.#busy.delete(tool),
    );
    void finished.then((result) => this.#parts.done(tool, result));
    return { plan, finished };
  }

  async #install(
    plan: InstallPlan,
    run: InstallCommand,
  ): Promise<InstallResult> {
    const { tool } = plan;
    const ended = await this.#parts.run(run, {
      env: this.#parts.env,
      signal: this.#closing.signal,
      onOutput: (text) => {
        for (let at = 0; at < text.length; at += MAX_INSTALL_OUTPUT_CHARS)
          this.#parts.output(
            tool,
            text.slice(at, at + MAX_INSTALL_OUTPUT_CHARS),
          );
      },
      ...(this.#parts.timeoutMs ? { timeoutMs: this.#parts.timeoutMs } : {}),
    });
    try {
      return await this.#result(plan, ended);
    } catch (error) {
      return failure(
        `Ariadne could not check the result: ${error instanceof Error ? error.message : String(error)}`,
        ended.log,
      );
    }
  }

  /** Stops every installer that is running; the host is stopping. */
  close(): void {
    this.#closing.abort();
  }

  async #result(plan: InstallPlan, ended: InstallRun): Promise<InstallResult> {
    const name = CONNECTION_DEFAULT_NAMES[plan.tool];
    const failed = (text: string) => failure(text, ended.log);
    if (ended.failure) return failed(ended.failure);
    if (ended.code !== 0)
      return failed(
        `The ${plan.action === 'update' ? 'update' : 'installer'} stopped with an error (exit code ${ended.code}). What it printed is below.`,
      );
    const version = await this.#parts.version(plan.tool);
    if (!version)
      return failed(
        `The installer finished, but Ariadne can't find ${name}. It went to ${plan.where ?? 'its usual folder'}; restart Ariadne, and if it still isn't found, put that folder on your PATH.`,
      );
    return {
      ok: true,
      text:
        plan.action === 'update'
          ? `${name} is at version ${version} now.`
          : `${name} ${version} is installed.`,
      version,
      log: ended.log,
    };
  }
}

/** A result that says what went wrong. */
function failure(text: string, log: string): InstallResult {
  return {
    ok: false,
    text: text.slice(0, MAX_INSTALL_TEXT_CHARS),
    version: null,
    log,
  };
}
