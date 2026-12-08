import type {
  AppearancePreferences,
  AppearanceWriteResult,
} from './appearance.ts';
import type {
  NoteCommandInput,
  NoteReadResult,
  NoteWriteResult,
  NoteListEntry,
  NoteChange,
} from './note.ts';
import type {
  ContainerCommand,
  ContainerRead,
  ContainerView,
  ContainerWrite,
  MembershipCommand,
  MembershipEntry,
  MembershipView,
  MembershipWrite,
  WorkspaceChange,
} from './workspace.ts';
import type { GroupedCommand, GroupedWrite } from './grouped.ts';
// Public environment-neutral contracts. Export feature contracts when introduced.
/** Bootstrap metadata only. No content, paths, environment, or general IPC. */
export interface ShellInfo {
  readonly apiVersion: 1;
  readonly platform: 'desktop';
}

export interface DesktopBridge {
  getShellInfo(): Promise<ShellInfo>;
  getAppearance(): Promise<AppearancePreferences>;
  setAppearance(value: AppearancePreferences): Promise<AppearanceWriteResult>;
  executeNote(command: NoteCommandInput): Promise<NoteWriteResult>;
  readNote(itemId: string): Promise<NoteReadResult>;
  listNotes(): Promise<readonly NoteListEntry[]>;
  noteChanges(after: number): Promise<readonly NoteChange[]>;
  onNoteChange(listener: (change: NoteChange) => void): () => void;
  executeContainer(command: ContainerCommand): Promise<ContainerWrite>;
  listContainers(): Promise<readonly ContainerView[]>;
  readContainer(itemId: string): Promise<ContainerRead>;
  executeMembership(command: MembershipCommand): Promise<MembershipWrite>;
  listMembers(containerId: string): Promise<readonly MembershipEntry[]>;
  readMembership(
    containerId: string,
    memberId: string,
  ): Promise<MembershipView>;
  onWorkspaceChange(listener: (change: WorkspaceChange) => void): () => void;
  executeGroup(command: GroupedCommand): Promise<GroupedWrite>;
}

export const shellInfoChannel = 'ariadne:shell-info:v1';

export const shellInfoSchema = z.strictObject({
  apiVersion: z.literal(1),
  platform: z.literal('desktop'),
});
export function isShellInfo(value: unknown): value is ShellInfo {
  return shellInfoSchema.safeParse(value).success;
}
export {
  defaultAppearance,
  isAppearancePreferences,
  appearancePreferencesSchema,
  appearanceWriteResultSchema,
  invalidAppearance,
  AppearanceValidationError,
  appearanceReadChannel,
  appearanceWriteChannel,
} from './appearance.ts';
export type {
  AppearancePreferences,
  AppearanceWriteResult,
} from './appearance.ts';
export {
  noteCommandChannel,
  noteReadChannel,
  noteListChannel,
  noteNotificationsChannel,
  noteChangedChannel,
  isNoteRead,
  isNoteWrite,
  isNoteChange,
  isNoteListEntry,
  noteCommandInputSchema,
  noteReadInputSchema,
  noteChangesInputSchema,
  noteReadResultSchema,
  noteWriteResultSchema,
  noteListResultSchema,
  noteChangesResultSchema,
} from './note.ts';
export {
  groupedCommandSchema,
  groupedWriteSchema,
  groupedCommandChannel,
  groupReferenceSchema,
} from './grouped.ts';
export type {
  GroupedCommand,
  GroupedWrite,
  GroupedStepResult,
  GroupReference,
  GroupStep,
} from './grouped.ts';
export {
  containerCommandSchema,
  containerViewSchema,
  containerLifecycleViewSchema,
  containerWriteSchema,
  containerReadSchema,
  containerListSchema,
  membershipCommandSchema,
  membershipWriteSchema,
  membershipListSchema,
  membershipReadSchema,
  workspaceChangeSchema,
  workspaceChangedChannel,
  containerCommandChannel,
  containerListChannel,
  containerReadChannel,
  membershipCommandChannel,
  membershipListChannel,
  membershipReadChannel,
} from './workspace.ts';
export type {
  ContainerCommand,
  ContainerRead,
  ContainerView,
  ContainerLifecycleView,
  ContainerWrite,
  MembershipCommand,
  MembershipEntry,
  MembershipView,
  MembershipWrite,
  WorkspaceChange,
} from './workspace.ts';
export {
  validationIssues,
  uuidV4Schema,
  sequenceSchema,
  hasBoundedShape,
} from './validation.ts';
export type { ValidationIssue } from './validation.ts';
export type {
  NoteCommandInput,
  NoteReadResult,
  NoteWriteResult,
  NoteView,
  NoteListEntry,
  NoteChange,
  EditorDocument,
} from './note.ts';
import { z } from 'zod';
export { AuthorizationDeniedError } from './authorization.ts';
