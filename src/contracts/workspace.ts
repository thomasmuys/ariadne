import { z } from 'zod';
import { sequenceSchema, uuidV4Schema } from './validation.ts';

const key = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9._:-]+$/);
const title = z.string().trim().min(1).max(200);
const description = z.string().max(10_000);
export const containerKindSchema = z.enum(['project', 'collection']);
const createContainerSchema = z.strictObject({
  kind: z.literal('create'),
  containerType: containerKindSchema,
  title,
  description,
  expectedRevision: z.literal(0),
  idempotencyKey: key,
});
const lifecycleContainerSchema = z.strictObject({
  kind: z.enum(['delete', 'restore']),
  itemId: uuidV4Schema,
  expectedRevision: sequenceSchema.positive(),
  idempotencyKey: key,
});
export const containerCommandSchema = z.discriminatedUnion('kind', [
  createContainerSchema,
  lifecycleContainerSchema,
]);
export type ContainerCommand = z.output<typeof containerCommandSchema>;
export const containerViewSchema = z.strictObject({
  itemId: uuidV4Schema,
  type: containerKindSchema,
  title,
  description,
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: false }),
});
export type ContainerView = z.output<typeof containerViewSchema>;
export const containerReadSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ready'),
    container: containerViewSchema,
  }),
  z.strictObject({ status: z.literal('missing') }),
]);
export type ContainerRead = z.output<typeof containerReadSchema>;
export const containerLifecycleViewSchema = z.strictObject({
  container: containerViewSchema,
  active: z.boolean(),
});
export type ContainerLifecycleView = z.output<
  typeof containerLifecycleViewSchema
>;
export const containerWriteSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('saved'),
    container: containerViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({
    status: z.literal('replayed'),
    container: containerViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({ status: z.literal('invalid'), reason: z.string().min(1) }),
  z.strictObject({ status: z.literal('missing'), reason: z.string().min(1) }),
  z.strictObject({
    status: z.literal('conflict'),
    base: containerLifecycleViewSchema.nullable(),
    current: containerLifecycleViewSchema,
    currentRevision: sequenceSchema.positive(),
  }),
  z.strictObject({ status: z.literal('retryable'), reason: z.string().min(1) }),
]);
export type ContainerWrite = z.output<typeof containerWriteSchema>;
export const containerListSchema = z.array(containerViewSchema).max(10_000);
export const membershipCommandSchema = z.strictObject({
  kind: z.enum(['add', 'remove']),
  containerId: uuidV4Schema,
  memberId: uuidV4Schema,
  expectedRevision: sequenceSchema,
  idempotencyKey: key,
});
export type MembershipCommand = z.output<typeof membershipCommandSchema>;
export const membershipViewSchema = z.strictObject({
  containerId: uuidV4Schema,
  memberId: uuidV4Schema,
  revision: sequenceSchema,
  attached: z.boolean(),
});
export type MembershipView = z.output<typeof membershipViewSchema>;
export const membershipWriteSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('saved'),
    membership: membershipViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({
    status: z.literal('replayed'),
    membership: membershipViewSchema,
    sequence: sequenceSchema.positive(),
  }),
  z.strictObject({
    status: z.literal('conflict'),
    base: membershipViewSchema.nullable(),
    current: membershipViewSchema,
  }),
  z.strictObject({ status: z.literal('missing'), reason: z.string().min(1) }),
  z.strictObject({ status: z.literal('invalid'), reason: z.string().min(1) }),
  z.strictObject({ status: z.literal('retryable'), reason: z.string().min(1) }),
]);
export type MembershipWrite = z.output<typeof membershipWriteSchema>;
export const membershipEntrySchema = z.strictObject({
  membership: membershipViewSchema,
  title: z.string().max(200),
  type: z.string().min(1).max(100),
});
export type MembershipEntry = z.output<typeof membershipEntrySchema>;
export const membershipListSchema = z.array(membershipEntrySchema).max(10_000);
export const membershipReadSchema = membershipViewSchema;
export const workspaceChangedChannel = 'ariadne:workspace-changed:v1';
export const containerCommandChannel = 'ariadne:container-command:v1';
export const containerListChannel = 'ariadne:container-list:v1';
export const containerReadChannel = 'ariadne:container-read:v1';
export const membershipCommandChannel = 'ariadne:membership-command:v1';
export const membershipListChannel = 'ariadne:membership-list:v1';
export const membershipReadChannel = 'ariadne:membership-read:v1';
export const workspaceChangeSchema = z.strictObject({
  sequence: sequenceSchema.positive(),
  containerId: uuidV4Schema,
});
export type WorkspaceChange = z.output<typeof workspaceChangeSchema>;
