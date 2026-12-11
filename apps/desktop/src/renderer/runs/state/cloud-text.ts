import type {
  AgentRun,
  CloudReadiness,
  RunHarness,
  RunWhere,
} from '@ariadne/contracts';

/** The agents that can work in the cloud, and how each one's cloud reads. */
export type CloudHarness = Extract<RunHarness, 'claude' | 'codex'>;

export const CLOUD_AGENTS: Record<
  CloudHarness,
  {
    /** Where a cloud run of it works. */
    place: string;
    /** Who its cloud runs' work goes to. */
    company: string;
    /** The button that opens its cloud. */
    open: string;
    /** The command that goes on with a cloud run in a terminal here. */
    continueCommand: (sessionId: string) => string;
  }
> = {
  claude: {
    place: 'a Claude Code session on claude.ai',
    company: 'Anthropic',
    open: 'Open in Claude',
    continueCommand: (id) => `claude --teleport ${id}`,
  },
  codex: {
    place: 'a Codex Cloud thread',
    company: 'OpenAI',
    open: 'Open Codex',
    continueCommand: (id) => `codex resume --cloud ${id}`,
  },
};

/** Whether runs of `harness` can work in the cloud. */
export function hasCloud(harness: RunHarness): harness is CloudHarness {
  return harness === 'claude' || harness === 'codex';
}

/** How a cloud run's agent's cloud reads; Claude Code's for any other. */
export function cloudAgent(
  run: Pick<AgentRun, 'harness'>,
): (typeof CLOUD_AGENTS)[CloudHarness] {
  return CLOUD_AGENTS[hasCloud(run.harness) ? run.harness : 'claude'];
}

/**
 * What the run form says under Where: why the cloud is not offered, or,
 * with the cloud picked, what it starts from. `push` offers Push first,
 * when GitHub lacks the branch's latest commits. Empty text: say nothing.
 */
export function cloudHint(
  readiness: CloudReadiness | undefined,
  where: RunWhere,
  harness: CloudHarness = 'claude',
): { text: string; push: boolean } {
  if (!readiness) return { text: '', push: false };
  if (readiness.state === 'unavailable')
    return { text: readiness.reason, push: false };
  if (where !== 'cloud') return { text: '', push: false };
  const intro = `Works in ${CLOUD_AGENTS[harness].place} from GitHub’s copy of ${readiness.repository}, and keeps going with this computer off. The cloud picks its model and permissions.`;
  const { branch, unpushed } = readiness;
  if (branch === null || unpushed === 0) return { text: intro, push: false };
  if (unpushed === null)
    return {
      text: `${intro} The branch ${branch} is not on GitHub yet, so the cloud starts from another one.`,
      push: true,
    };
  const commits =
    unpushed === 1
      ? `1 commit on ${branch} is not on GitHub yet, so the cloud won’t see it.`
      : `${unpushed} commits on ${branch} are not on GitHub yet, so the cloud won’t see them.`;
  return { text: `${intro} ${commits}`, push: true };
}
