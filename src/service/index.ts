// Internal desktop feasibility operation. Product operations arrive with their features.
export { runNativeProbe } from './infrastructure/native-probe.ts';
export { BackgroundService } from './background.ts';
export type { BackgroundJob, JobHandle, JobResult } from './background.ts';
export type {
  NativeProbeEvidence,
  NativeProbeOptions,
  NativeProbePhase,
} from './infrastructure/native-probe.ts';
export { createLocalAppearanceService } from './appearance.ts';
export type { AppearancePersistence } from './appearance.ts';
export { ApplicationAuthorizationError } from './application.ts';
export type { Actor, ApplicationService } from './application.ts';
export type { Authorship, ChangeAttribution } from './attribution.ts';
