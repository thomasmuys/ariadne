import { z } from 'zod';
import { AiMethods } from './ai.ts';
import { ArtifactEvents, ArtifactMethods } from './artifacts.ts';
import { MailEvents, MailMethods } from './mail.ts';
import { MailAttachmentMethods } from './mail-attachments.ts';
import { MailDraftMethods } from './mail-drafts.ts';
import { MailFolderMethods } from './mail-folders.ts';
import { MailLaterEvents, MailLaterMethods } from './mail-later.ts';
import { MailUnsubscribeMethods } from './mail-unsubscribe.ts';
import { BacklinkEvents, BacklinkMethods } from './backlinks.ts';
import { BackupEvents, BackupMethods } from './backups.ts';
import { BrowserEvents, BrowserMethods } from './browser.ts';
import { BookmarkEvents, BrowserHistoryMethods } from './browser-history.ts';
import { TopSiteEvents, TopSiteMethods } from './top-sites.ts';
import { CalendarEvents, CalendarMethods } from './calendars.ts';
import { SettingsChanged, SettingsMethods } from './settings.ts';
export * from './settings.ts';
import { MeetingAlertEvents, MeetingAlertMethods } from './meeting-alerts.ts';
import { CaptureMethods } from './capture.ts';
import { ClipMethods } from './clips.ts';
import { ProjectFileMethods } from './project-files.ts';
import { CommentEvents, CommentMethods } from './comments.ts';
import { ConnectionEvents, ConnectionMethods } from './connections.ts';
import { ToolInstallEvents, ToolInstallMethods } from './tool-install.ts';
import { ConversationEvents, ConversationMethods } from './conversations.ts';
import { IdentityEvents, IdentityMethods } from './identities.ts';
import { CustomFieldMethods } from './custom-fields.ts';
import { DailyMethods } from './daily.ts';
import { DatabaseEvents, DatabaseMethods } from './databases.ts';
import { DatabaseBulkMethods } from './database-bulk.ts';
import { DatabaseCsvMethods } from './database-csv.ts';
import { DatabaseTemplateMethods } from './database-templates.ts';
import { DatabaseLinkMethods } from './database-links.ts';
import { DatabaseRowMethods } from './database-queries.ts';
import { DatabaseViewEvents, DatabaseViewMethods } from './database-views.ts';
import { DiagnosticMethods } from './diagnostics.ts';
import { ResourceMethods } from './resources.ts';
import { FileMethods } from './files.ts';
import { ImproveMethods } from './improve.ts';
import { LinkMethods } from './links.ts';
import { MemoryMethods } from './memory.ts';
import { NoParams } from './no-params.ts';
import { listChange } from './list-changes.ts';
import { Page, PageId, PageMethods } from './pages.ts';
import { SampleEvents, SampleMethods } from './sample.ts';
import { SearchMethods } from './search.ts';
import {
  ProjectActivityEvents,
  ProjectActivityMethods,
} from './project-activity.ts';
import { ProjectEvents, ProjectMethods } from './projects.ts';
import { ProjectWorkspaceMethods } from './project-workspace.ts';
import {
  ProjectInstructionsEvents,
  ProjectInstructionsMethods,
} from './project-instructions.ts';
import { ProjectMemoryEvents, ProjectMemoryMethods } from './project-memory.ts';
import {
  ProjectSharedFolderEvents,
  ProjectSharedFolderMethods,
} from './project-shared-folder.ts';
import { SharedFileEvents, SharedFileMethods } from './shared-files.ts';
import { AgentNoteEvents, AgentNoteMethods } from './agent-notes.ts';
import { RewriteEvents, RewriteMethods } from './rewrite.ts';
import { PromptEvents, PromptMethods } from './prompts.ts';
import { RunCommentEvents, RunCommentMethods } from './run-comments.ts';
import { CopyMethods } from './working-copies.ts';
import { RunEvents, RunMethods } from './runs.ts';
import { NeedsYouEvents, NeedsYouMethods } from './needs-you.ts';
import { AgentToldMethods } from './agent-told-methods.ts';
import {
  RepositoryInstructionsEvents,
  RepositoryInstructionsMethods,
} from './repository-instructions.ts';
import {
  RepositoryCloneEvents,
  RepositoryCloneMethods,
} from './repository-clone.ts';
import { RunSearchMethods } from './run-filters.ts';
import { RunPlanMethods } from './run-plan.ts';
import { SavedViewEvents, SavedViewMethods } from './saved-views.ts';
import { ScheduleEvents, ScheduleMethods } from './schedules.ts';
import { ShortcutEvents, ShortcutMethods } from './shortcuts.ts';
import { SprintMethods } from './sprints.ts';
import { TaskActivityMethods } from './task-activity.ts';
import { TaskBulkMethods } from './task-bulk.ts';
import { TaskCommentMethods } from './task-comments.ts';
import { TaskTodayMethods } from './task-today.ts';
import { TaskTrashMethods } from './task-trash.ts';
import { TaskEvents, TaskMethods } from './tasks.ts';
import { TimeEvents, TimeMethods } from './time.ts';
import { UsageEvents, UsageMethods } from './usage.ts';
import { UsageSummaryEvents, UsageSummaryMethods } from './usage-summary.ts';
import { OutsideUsageEvents, OutsideUsageMethods } from './usage-outside.ts';
import { UsageLimitsEvents, UsageLimitsMethods } from './usage-limits.ts';
import { UsagePlanEvents, UsagePlanMethods } from './usage-plans.ts';

export * from './ai.ts';
export * from './artifacts.ts';
export * from './backlinks.ts';
export * from './backups.ts';
export * from './browser.ts';
export * from './browser-history.ts';
export * from './top-sites.ts';
export * from './browser-profile.ts';
export * from './calendars.ts';
export * from './calendar-calls.ts';
export * from './meeting-alerts.ts';
export * from './capture.ts';
export * from './colors.ts';
export * from './clips.ts';
export * from './project-files.ts';
export * from './comments.ts';
export * from './connection-ids.ts';
export * from './connections.ts';
export * from './tool-install.ts';
export * from './conversations.ts';
export * from './conversation-attachments.ts';
export * from './conversation-answers.ts';
export * from './sign-in-problems.ts';
export * from './custom-fields.ts';
export * from './databases.ts';
export * from './database-links.ts';
export * from './database-bulk.ts';
export * from './database-csv.ts';
export * from './database-templates.ts';
export * from './database-queries.ts';
export * from './database-views.ts';
export * from './property-values.ts';
export * from './property-convert.ts';
export * from './daily.ts';
export * from './diagnostics.ts';
export * from './resources.ts';
export * from './diagnostic-redact.ts';
export * from './files.ts';
export * from './identities.ts';
export * from './sign-in.ts';
export * from './file-types.ts';
export * from './improve.ts';
export * from './links.ts';
export * from './list-changes.ts';
export * from './mail.ts';
export * from './mail-attachments.ts';
export * from './mail-drafts.ts';
export * from './mail-folders.ts';
export * from './mail-folder-key.ts';
export * from './mail-later.ts';
export * from './mail-unsubscribe.ts';
export * from './mail-urls.ts';
export * from './memory.ts';
export * from './models.ts';
export * from './pages.ts';
export * from './search.ts';
export * from './search-scope.ts';
export * from './project-activity.ts';
export * from './projects.ts';
export * from './project-workspace.ts';
export * from './project-instructions.ts';
export * from './project-memory.ts';
export * from './project-shared-folder.ts';
export * from './shared-files.ts';
export * from './agent-notes.ts';
export * from './rewrite.ts';
export * from './prompts.ts';
export * from './runs.ts';
export * from './working-copies.ts';
export * from './run-cloud.ts';
export * from './agent-told.ts';
export * from './repository-instructions.ts';
export * from './repository-clone.ts';
export * from './run-attention.ts';
export * from './needs-you.ts';
export * from './run-filters.ts';
export * from './run-plan.ts';
export * from './run-comments.ts';
export * from './run-diff.ts';
export * from './sample.ts';
export * from './saved-views.ts';
export * from './schedules.ts';
export * from './shortcuts.ts';
export * from './sprints.ts';
export * from './tasks.ts';
export * from './task-activity.ts';
export * from './task-activity-text.ts';
export * from './task-blocks.ts';
export * from './task-bulk.ts';
export * from './task-comments.ts';
export * from './task-today.ts';
export * from './task-upcoming.ts';
export * from './task-trash.ts';
export * from './positions.ts';
export * from './task-repeat.ts';
export * from './tasks-block.ts';
export * from './database-block.ts';
export * from './math.ts';
export * from './web-embed.ts';
export * from './time.ts';
export * from './usage.ts';
export * from './usage-prices.ts';
export * from './usage-summary.ts';
export * from './usage-breakdown.ts';
export * from './usage-outside.ts';
export * from './usage-limits.ts';
export * from './usage-plans.ts';

/** Version of the wire protocol between the host and its clients. */
export const PROTOCOL_VERSION = 1;

/** Port the host listens on by default, on the loopback interface only. */
export const DEFAULT_HOST_PORT = 47700;

/** Address a client on the same machine uses to reach the host. */
export const DEFAULT_HOST_URL = `ws://127.0.0.1:${DEFAULT_HOST_PORT}`;

/** WebSocket subprotocol every client asks for; the host answers with it. */
export const RPC_SUBPROTOCOL = 'ariadne.v1';

/** Environment variable a parent process uses to hand the host its token. */
export const HOST_TOKEN_ENV = 'ARIADNE_HOST_TOKEN';

/**
 * File in the data folder where the running host tells local clients how to
 * reach it. Readable by the current user only.
 */
export const HOST_CONNECTION_FILE = 'host.json';

const TOKEN_PREFIX = 'ariadne.token.';

/**
 * Secret a client must present to connect. Base64url, so it is valid inside a
 * `Sec-WebSocket-Protocol` header; at least 32 characters.
 */
export const HostToken = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/);
export type HostToken = z.infer<typeof HostToken>;

/** Contents of `HOST_CONNECTION_FILE`. */
export const HostConnectionInfo = z.object({
  url: z.string().startsWith('ws://'),
  token: HostToken,
  pid: z.number().int().positive(),
});
export type HostConnectionInfo = z.infer<typeof HostConnectionInfo>;

/**
 * Subprotocols a client passes when it opens the WebSocket. Browsers cannot
 * set headers on a WebSocket, so the token travels as a subprotocol.
 */
export function hostSubprotocols(token: HostToken): string[] {
  return [RPC_SUBPROTOCOL, `${TOKEN_PREFIX}${token}`];
}

/** Reads the token back out of the subprotocols a client offered. */
export function tokenFromSubprotocols(
  protocols: Iterable<string>,
): string | undefined {
  for (const protocol of protocols) {
    if (protocol.startsWith(TOKEN_PREFIX)) {
      return protocol.slice(TOKEN_PREFIX.length);
    }
  }
  return undefined;
}

/**
 * Whether agents (Claude Code, Codex) can reach the workspace over MCP, and
 * why not when they cannot.
 */
export const AgentAccess = z.discriminatedUnion('status', [
  z.object({ status: z.literal('on'), url: z.string().max(200) }),
  z.object({ status: z.literal('off'), reason: z.string().min(1).max(200) }),
]);
export type AgentAccess = z.infer<typeof AgentAccess>;

/** Reply to the `health` call every client makes when it connects to the host. */
export const HealthResponse = z.object({
  status: z.literal('ok'),
  protocolVersion: z.number().int().positive(),
  hostVersion: z.string().min(1),
  startedAt: z.iso.datetime(),
  /** Missing from older hosts and from hosts started without MCP. */
  agentAccess: AgentAccess.optional(),
  /** The host process's memory now (resident set), in MB; missing from older hosts. */
  memoryMb: z.number().nonnegative().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** A request from a client to the host over the RPC connection. */
export const RpcRequest = z.object({
  id: z.string().min(1),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof RpcRequest>;

/** Error codes the host puts in `RpcResponse.error.code`. */
export const RpcErrorCode = z.enum([
  'parse_error',
  'invalid_request',
  'method_not_found',
  'invalid_params',
  /** The request was well formed but cannot be done, such as a missing page. */
  'bad_request',
  'internal_error',
]);
export type RpcErrorCode = z.infer<typeof RpcErrorCode>;

/**
 * The host's answer to one request: a result or an error, never both.
 * `type` leaves room for host-pushed messages (events) on the same connection.
 * `id` is null only when the request was too broken to read its id.
 */
export const RpcResponse = z.union([
  z
    .object({
      type: z.literal('response'),
      id: z.string().min(1),
      result: z.unknown(),
    })
    .strict(),
  z
    .object({
      type: z.literal('response'),
      id: z.string().min(1).nullable(),
      error: z.object({ code: RpcErrorCode, message: z.string() }),
    })
    .strict(),
]);
export type RpcResponse = z.infer<typeof RpcResponse>;

/**
 * Something the host tells a client without being asked, on the same
 * connection as responses.
 */
export const HostEvent = z.discriminatedUnion('event', [
  /** A Yjs update to a page the client watches, made by someone else. */
  z.object({
    type: z.literal('event'),
    event: z.literal('page.updated'),
    data: z.object({
      id: PageId,
      update: z.string(),
      /** Set when the AI made the change, so editors can undo it. */
      by: z.literal('ai').optional(),
    }),
  }),
  /** The page tree or the trash changed (pages created, renamed, moved, trashed, restored or deleted). */
  z.object({
    type: z.literal('event'),
    event: z.literal('pages.changed'),
    data: listChange(Page, PageId),
  }),
  /**
   * Links to these pages were added or removed, so their backlinks changed.
   * Sent to every client, including the one that made the change.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('backlinks.changed'),
    data: z.object({ ids: z.array(PageId) }),
  }),
  /** A page has a new saved version. Sent to clients watching the page. */
  z.object({
    type: z.literal('event'),
    event: z.literal('page.versions'),
    data: z.object({ id: PageId }),
  }),
  ...BacklinkEvents,
  ...TaskEvents,
  ...DatabaseEvents,
  ...DatabaseViewEvents,
  ...TimeEvents,
  ...SavedViewEvents,
  ...ProjectEvents,
  ...ProjectActivityEvents,
  ...ProjectInstructionsEvents,
  ...ProjectMemoryEvents,
  ...ProjectSharedFolderEvents,
  ...SharedFileEvents,
  ...AgentNoteEvents,
  ...RepositoryInstructionsEvents,
  ...RepositoryCloneEvents,
  ...SampleEvents,
  ...ShortcutEvents,
  ...CommentEvents,
  ...RunEvents,
  ...NeedsYouEvents,
  ...RunCommentEvents,
  ...ScheduleEvents,
  ...PromptEvents,
  ...ConversationEvents,
  ...RewriteEvents,
  ...BrowserEvents,
  ...BookmarkEvents,
  ...TopSiteEvents,
  ...BackupEvents,
  ...ArtifactEvents,
  ...CalendarEvents,
  SettingsChanged,
  ...MeetingAlertEvents,
  ...MailEvents,
  ...MailLaterEvents,
  ...ConnectionEvents,
  ...IdentityEvents,
  ...ToolInstallEvents,
  ...UsageEvents,
  ...UsageSummaryEvents,
  ...OutsideUsageEvents,
  ...UsageLimitsEvents,
  ...UsagePlanEvents,
]);
export type HostEvent = z.infer<typeof HostEvent>;

/**
 * Every method the host serves, with the schema of its params and its result.
 * Both sides validate against these at the boundary.
 */
export const RpcMethods = {
  health: { params: NoParams, result: HealthResponse },
  ...PageMethods,
  ...BacklinkMethods,
  ...SearchMethods,
  ...TaskMethods,
  ...TaskBulkMethods,
  ...TaskTodayMethods,
  ...TaskActivityMethods,
  ...TaskCommentMethods,
  ...TaskTrashMethods,
  ...SprintMethods,
  ...CustomFieldMethods,
  ...DatabaseMethods,
  ...DatabaseRowMethods,
  ...DatabaseBulkMethods,
  ...DatabaseTemplateMethods,
  ...DatabaseCsvMethods,
  ...DatabaseLinkMethods,
  ...DatabaseViewMethods,
  ...SavedViewMethods,
  ...TimeMethods,
  ...DailyMethods,
  ...ProjectMethods,
  ...ProjectActivityMethods,
  ...ProjectWorkspaceMethods,
  ...ProjectInstructionsMethods,
  ...ProjectMemoryMethods,
  ...ProjectSharedFolderMethods,
  ...SharedFileMethods,
  ...AgentNoteMethods,
  ...SampleMethods,
  ...CaptureMethods,
  ...ShortcutMethods,
  ...FileMethods,
  ...LinkMethods,
  ...ClipMethods,
  ...ProjectFileMethods,
  ...AiMethods,
  ...ConnectionMethods,
  ...IdentityMethods,
  ...ToolInstallMethods,
  ...CommentMethods,
  ...RunMethods,
  ...CopyMethods,
  ...NeedsYouMethods,
  ...AgentToldMethods,
  ...RepositoryInstructionsMethods,
  ...RepositoryCloneMethods,
  ...RunSearchMethods,
  ...RunPlanMethods,
  ...RunCommentMethods,
  ...ScheduleMethods,
  ...PromptMethods,
  ...ConversationMethods,
  ...RewriteMethods,
  ...MemoryMethods,
  ...BrowserMethods,
  ...BrowserHistoryMethods,
  ...TopSiteMethods,
  ...BackupMethods,
  ...ArtifactMethods,
  ...ImproveMethods,
  ...CalendarMethods,
  ...SettingsMethods,
  ...MeetingAlertMethods,
  ...MailMethods,
  ...MailAttachmentMethods,
  ...MailDraftMethods,
  ...MailFolderMethods,
  ...MailLaterMethods,
  ...MailUnsubscribeMethods,
  ...DiagnosticMethods,
  ...ResourceMethods,
  ...UsageMethods,
  ...UsageSummaryMethods,
  ...OutsideUsageMethods,
  ...UsageLimitsMethods,
  ...UsagePlanMethods,
} as const;
export type RpcMethodName = keyof typeof RpcMethods;
export type RpcParams<M extends RpcMethodName> = z.output<
  (typeof RpcMethods)[M]['params']
>;
/** What a client passes: defaults may be left out. */
export type RpcInput<M extends RpcMethodName> = z.input<
  (typeof RpcMethods)[M]['params']
>;
export type RpcResult<M extends RpcMethodName> = z.output<
  (typeof RpcMethods)[M]['result']
>;
