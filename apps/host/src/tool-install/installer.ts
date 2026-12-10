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
import {
  planInstall,
  type InstallCommand,
  type InstallProbe,
  type PlannedInstall,
} from './install-plan.ts';
import type { InstallRun, RunOptions } from './install-run.ts';
import { isNewer } from './latest-version.ts';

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
  /**
   * The last plan shown for each tool and step, so Install runs what the
   * user agreed to, and answers without planning again.
   */
  readonly #shown = new Map<string, { at: number; planned: PlannedInstall }>();

  constructor(parts: InstallerParts) {
    this.#parts = parts;
  }

  /** What installing or updating `tool` would run here. */
  async plan(tool: InstallTool, action: InstallAction): Promise<InstallPlan> {
    const planned = fitted(await planInstall(this.#parts.probe, tool, action));
    this.#shown.set(`${tool}:${action}`, { at: Date.now(), planned });
    return planned.plan;
  }

  /** The plan shown a moment ago, else a new one. */
  async #planned(
    tool: InstallTool,
    action: InstallAction,
  ): Promise<PlannedInstall> {
    const shown = this.#shown.get(`${tool}:${action}`);
    this.#shown.delete(`${tool}:${action}`);
    if (shown && Date.now() - shown.at < SHOWN_PLAN_MS) return shown.planned;
    return fitted(await planInstall(this.#parts.probe, tool, action));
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
      planned = await this.#planned(tool, action);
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
    const before =
      plan.action === 'update' ? await this.#parts.version(tool) : undefined;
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
      return await this.#result(plan, ended, before);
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

  async #result(
    plan: InstallPlan,
    ended: InstallRun,
    before: string | undefined,
  ): Promise<InstallResult> {
    const name = CONNECTION_DEFAULT_NAMES[plan.tool];
    const failed = (text: string) => failure(text, ended.log);
    // Closing: start nothing more.
    if (ended.failure || this.#closing.signal.aborted)
      return failed(ended.failure ?? 'Ariadne closed while installing.');
    if (ended.code !== 0)
      return failed(
        `The ${plan.action === 'update' ? 'update' : 'installer'} stopped with an error (exit code ${ended.code}). What it printed is below.`,
      );
    const version = await this.#parts.version(plan.tool);
    if (!version)
      return failed(
        `The installer finished, but Ariadne can't find ${name}. It went to ${plan.where ?? 'its usual folder'}; restart Ariadne, and if it still isn't found, put that folder on your PATH.`,
      );
    if (before !== undefined && !isNewer(version, before))
      return failed(
        `The update finished, but Ariadne still finds ${name} ${version}. If it says it is up to date, the newest version may not have reached it yet; otherwise another copy of ${name} comes first on your PATH.`,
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

/** How long a shown plan is what Install runs. */
const SHOWN_PLAN_MS = 10 * 60 * 1000;

/** A plan with its texts cut to what the contract allows (paths can be long). */
function fitted({ plan, run }: PlannedInstall): PlannedInstall {
  const cut = (text: string | null) =>
    text === null ? null : text.slice(0, MAX_INSTALL_TEXT_CHARS);
  return {
    plan: {
      ...plan,
      where: cut(plan.where),
      blocked: cut(plan.blocked),
      manual: plan.manual.slice(0, MAX_INSTALL_TEXT_CHARS),
    },
    run,
  };
}
