import type {
  ClonePhase,
  CloneProblemKind,
  RepositoryClone,
} from '@ariadne/contracts';

/** What each phase is called while it works. */
const PHASES: Readonly<Record<ClonePhase, string>> = {
  starting: 'Connecting',
  counting: 'Preparing',
  receiving: 'Downloading',
  resolving: 'Checking what came',
  checkout: 'Writing files',
  lfs: 'Downloading large files',
  linking: 'Linking to the project',
};

/** `Downloading`: the step a clone is at. */
export const phaseName = (phase: ClonePhase): string => PHASES[phase];

/** `37% · 1.2 MiB, 2.0 MiB/s`: how far the step is; empty when Git doesn't say. */
export function amountText({ percent, detail }: RepositoryClone): string {
  return [percent === null ? '' : `${Math.round(percent)}%`, detail]
    .filter((part) => part !== '')
    .join(' · ');
}

/** `Downloading 37% · 1.2 MiB, 2.0 MiB/s`: where a clone is now. */
export function phaseText(clone: RepositoryClone): string {
  const amount = amountText(clone);
  return amount === ''
    ? phaseName(clone.phase)
    : `${phaseName(clone.phase)} ${amount}`;
}

/** A clone's state in a line, for the Folders group and screen readers. */
export function statusText(clone: RepositoryClone): string {
  switch (clone.state) {
    case 'cloning':
      return `Cloning ${clone.name}: ${phaseText(clone)}`;
    case 'done':
      return clone.defaultBranch === null
        ? `Cloned ${clone.name}.`
        : `Cloned ${clone.name}. Its default branch is ${clone.defaultBranch}.`;
    case 'cancelled':
      return `Cancelled the clone of ${clone.name}.`;
    case 'failed':
      return clone.problem?.message ?? `The clone of ${clone.name} failed.`;
  }
}

/**
 * The fix a failed clone offers first: sign in as its identity, pick
 * another folder, or try again.
 */
export type CloneFix = 'sign-in' | 'pick-folder' | 'try-again' | 'none';

export function fixFor(kind: CloneProblemKind): CloneFix {
  switch (kind) {
    case 'access':
      return 'sign-in';
    case 'folder':
    case 'disk-full':
      return 'pick-folder';
    case 'offline':
    case 'host-key':
    case 'no-git':
    case 'failed':
      return 'try-again';
    case 'project':
      return 'none';
  }
}

/** The fix's button, in the words the user acts on. */
export function fixLabel(fix: CloneFix, clone: RepositoryClone): string {
  switch (fix) {
    case 'sign-in':
      return `Sign in as ${clone.identityName}`;
    case 'pick-folder':
      return 'Pick another folder';
    case 'try-again':
    case 'none':
      return 'Try again';
  }
}
