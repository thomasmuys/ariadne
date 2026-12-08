import { z } from 'zod';
import { hasBoundedShape, uuidV4Schema } from './validation.ts';
import { noteWriteResultSchema } from './note.ts';
import type { NoteWriteResult } from './note.ts';
import { containerWriteSchema, membershipWriteSchema } from './workspace.ts';
import type { ContainerWrite, MembershipWrite } from './workspace.ts';

const stepId = z.string().min(1).max(64).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/);
export const groupReferenceSchema = z.strictObject({ step: stepId });
export type GroupReference = z.output<typeof groupReferenceSchema>;
export const groupedCommandSchema = z.strictObject({
  steps: z.array(z.strictObject({
    stepId,
    kind: z.enum(['note', 'container', 'membership']),
    command: z.unknown(),
  })).min(1).max(32),
}).refine(hasBoundedShape);
export type GroupedCommand = z.output<typeof groupedCommandSchema>;
export interface GroupStep {
  readonly id: string;
  readonly step: number;
}
export type GroupedStepResult =
  | { readonly stepId: string; readonly kind: 'note'; readonly result: Extract<NoteWriteResult, { status: 'saved' }> }
  | { readonly stepId: string; readonly kind: 'container'; readonly result: Extract<ContainerWrite, { status: 'saved' }> }
  | { readonly stepId: string; readonly kind: 'membership'; readonly result: Extract<MembershipWrite, { status: 'saved' }> };
export type GroupedWrite =
  | { readonly status: 'saved'; readonly groupId: string; readonly steps: readonly GroupedStepResult[] }
  | { readonly status: 'rejected'; readonly stepId: string | null; readonly reason: string; readonly failureStatus?: 'invalid' | 'missing' | 'unsupported' | 'conflict' | 'retryable' | 'replayed' };
export const groupedCommandChannel = 'ariadne:grouped-command:v1';
export const groupedWriteSchema = z.custom<GroupedWrite>((value) => {
  if (!hasBoundedShape(value) || typeof value !== 'object' || value === null)
    return false;
  const row = value as Record<string, unknown>;
  if (row.status === 'rejected')
    return (row.stepId === null || stepId.safeParse(row.stepId).success)
      && typeof row.reason === 'string'
      && row.reason.length > 0
      && row.reason.length <= 300
      && (row.failureStatus === undefined || ['invalid', 'missing', 'unsupported', 'conflict', 'retryable', 'replayed'].includes(String(row.failureStatus)));
  if (row.status !== 'saved' || !uuidV4Schema.safeParse(row.groupId).success || !Array.isArray(row.steps) || row.steps.length < 1 || row.steps.length > 32)
    return false;
  return row.steps.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const step = value as Record<string, unknown>;
    if (!stepId.safeParse(step.stepId).success) return false;
    const result = step.kind === 'note'
      ? noteWriteResultSchema.safeParse(step.result)
      : step.kind === 'container'
        ? containerWriteSchema.safeParse(step.result)
        : step.kind === 'membership'
          ? membershipWriteSchema.safeParse(step.result)
          : null;
    return result?.success === true && result.data.status === 'saved';
  });
});
