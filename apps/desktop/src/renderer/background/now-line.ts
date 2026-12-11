import type { BackgroundNow } from '../../background/channels.ts';

/**
 * The Right now line of Settings › Background: since when Ariadne runs,
 * its agent runs at work and the memory it uses, leaving out what the host
 * can't say now. `now` is the current time, for "since" on another day.
 */
export function nowLine(state: BackgroundNow, now: Date): string {
  const since = new Date(state.since);
  const time = since.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const sameDay = since.toDateString() === now.toDateString();
  const when = sameDay
    ? time
    : `${since.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
  const parts = [`Running since ${when}`];
  if (state.runsWorking !== null)
    parts.push(
      state.runsWorking === 0
        ? 'no agent runs working'
        : state.runsWorking === 1
          ? '1 agent run working'
          : `${state.runsWorking} agent runs working`,
    );
  if (state.memoryMb !== null)
    parts.push(`about ${Math.round(state.memoryMb)} MB of memory`);
  return parts.join(' · ');
}
