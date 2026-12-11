import type { CloudReadiness, RunWhere } from '@ariadne/contracts';

/**
 * What the run form says under Where: why the cloud is not offered, or,
 * with the cloud picked, what it starts from. `push` offers Push first,
 * when GitHub lacks the branch's latest commits. Empty text: say nothing.
 */
export function cloudHint(
  readiness: CloudReadiness | undefined,
  where: RunWhere,
): { text: string; push: boolean } {
  if (!readiness) return { text: '', push: false };
  if (readiness.state === 'unavailable')
    return { text: readiness.reason, push: false };
  if (where !== 'cloud') return { text: '', push: false };
  const intro = `Works in a Claude Code session on claude.ai from GitHub’s copy of ${readiness.repository}, and keeps going with this computer off. The session picks its model and permissions there.`;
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
