import type { NeedsYouItem } from '@ariadne/contracts';

/** Run ids for tests. */
const RUN_A = '00000000-0000-4000-8000-0000000000a1';
export const RUN_B = '00000000-0000-4000-8000-0000000000b2';
const RUN_C = '00000000-0000-4000-8000-0000000000c3';
const REQUEST = '00000000-0000-4000-8000-00000000f001';
export const PROJECT = '00000000-0000-4000-8000-0000000000e1';

/** A permission prompt from Claude to run `command`. */
export function permission(
  fields: Partial<Extract<NeedsYouItem, { kind: 'permission' }>> = {},
  command = 'adb logcat -c',
): NeedsYouItem {
  return {
    kind: 'permission',
    key: `permission:${RUN_A}:${REQUEST}`,
    projectId: PROJECT,
    runId: RUN_A,
    title: 'Fix the lantern flicker',
    harness: 'claude',
    folder: '/work/lantern',
    waitingSince: '2026-12-12T08:36:00.000Z',
    requestId: REQUEST,
    tool: 'Bash',
    input: JSON.stringify({ command }),
    group: 'questions',
    read: false,
    snoozedUntil: null,
    ...fields,
  };
}

/** A run's work waiting for review. */
export function review(
  fields: Partial<Extract<NeedsYouItem, { kind: 'review' }>> = {},
): NeedsYouItem {
  return {
    kind: 'review',
    key: `review:${RUN_B}`,
    projectId: null,
    runId: RUN_B,
    title: 'Add a pause menu',
    harness: 'codex',
    folder: '/work/game',
    waitingSince: '2026-12-12T06:00:00.000Z',
    branch: 'ariadne/pause-menu',
    group: 'plans',
    read: true,
    snoozedUntil: null,
    ...fields,
  };
}

/** A run that failed. */
export function failed(
  fields: Partial<Extract<NeedsYouItem, { kind: 'failed' }>> = {},
): NeedsYouItem {
  return {
    kind: 'failed',
    key: `failed:${RUN_C}:2026-12-11T09:00:00.000Z`,
    projectId: null,
    runId: RUN_C,
    title: 'Nightly sync',
    harness: 'claude',
    folder: '/work/home',
    waitingSince: '2026-12-11T09:00:00.000Z',
    error: 'Claude Code is not signed in.',
    group: 'problems',
    read: false,
    snoozedUntil: null,
    ...fields,
  };
}
