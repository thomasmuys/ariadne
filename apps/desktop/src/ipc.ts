import { appHistoryApi } from './app-history/channels.ts';
import { appMenuApi } from './app-menu/channels.ts';
import { backgroundApi } from './background/channels.ts';
import { resourcesApi } from './resources/channels.ts';
import { backupApi } from './backup-channels.ts';
import type { RendererIpc } from './bridge-ipc.ts';
import { bookmarkImportApi } from './browser-tabs/bookmark-import-channels.ts';
import { browserApi } from './browser-tabs/channels.ts';
import { defaultBrowserApi } from './browser-tabs/default-browser-channels.ts';
import { extensionsApi } from './browser-tabs/extension-channels.ts';
import { captureApi } from './capture-channels.ts';
import { desktopApi } from './desktop-channels.ts';
import { diagnosticsApi } from './diagnostics/channels.ts';
import { filesApi } from './files/channels.ts';
import { csvApi } from './csv/channels.ts';
import { helpApi } from './help/guide-channels.ts';
import { projectFilesApi } from './project-files/channels.ts';
import { sharedFilesApi } from './shared-files/channels.ts';
import { hostApi } from './host-channels.ts';
import { mailApi } from './mail/channels.ts';
import { meetingAlertsApi } from './meeting-alerts/channels.ts';
import { runNoticesApi } from './run-notices/channels.ts';
import { noticePauseApi } from './notices/channels.ts';
import { taskRemindersApi } from './task-reminders/channels.ts';
import { themeApi } from './theme-channels.ts';
import { updateApi } from './update-channels.ts';

/** Host methods a window may call. Everything else stays in the main process. */
export const RENDERER_METHODS = [
  'pages.list',
  'pages.create',
  'pages.createFromTemplate',
  'pages.duplicate',
  'pages.undoDuplicate',
  'pages.setTemplate',
  'pages.setDatabase',
  'databases.row',
  'databases.table',
  'databases.properties',
  'databases.rows',
  'databases.covers',
  'databases.people',
  'databases.rowVersion',
  'databases.setValue',
  'databases.setMany',
  'databases.undoSetMany',
  'databases.duplicateRows',
  'databases.templates',
  'databases.newRow',
  'databases.createTemplate',
  'databases.setDefaultTemplate',
  'databases.duplicate',
  'databases.previewCsv',
  'databases.importCsv',
  'databases.exportCsv',
  'databases.trashRows',
  'databases.restoreRows',
  'databases.addProperty',
  'databases.addChoice',
  'databases.changeProperty',
  'databases.previewRetype',
  'databases.duplicateProperty',
  'databases.moveProperty',
  'databases.deleteProperty',
  'databases.restoreProperty',
  'databases.views',
  'databases.createView',
  'databases.updateView',
  'databases.duplicateView',
  'databases.moveView',
  'databases.deleteView',
  'databases.restoreView',
  'pages.rename',
  'pages.setIcon',
  'pages.move',
  'pages.delete',
  'pages.listTrash',
  'pages.untrash',
  'pages.deleteForever',
  'pages.emptyTrash',
  'pages.load',
  'pages.update',
  'pages.search',
  'search.meaning',
  'conversations.search',
  'backlinks.list',
  'backlinks.mentions',
  'backlinks.link',
  'backlinks.undoLink',
  'pages.history',
  'pages.version',
  'pages.restore',
  'daily.list',
  'daily.open',
  'sample.get',
  'sample.add',
  'sample.remove',
  'tasks.list',
  'tasks.search',
  'tasks.create',
  'tasks.rename',
  'tasks.move',
  'tasks.delete',
  'tasks.setFields',
  'tasks.changeMany',
  'tasks.planToday',
  'tasks.undoMany',
  'tasks.deleteMany',
  'tasks.listTrash',
  'tasks.untrash',
  'tasks.deleteForever',
  'tasks.emptyTrash',
  'tasks.setBlock',
  'taskLabels.list',
  'taskLabels.create',
  'taskLabels.update',
  'taskLabels.delete',
  'sprints.list',
  'sprints.create',
  'sprints.update',
  'sprints.close',
  'sprints.delete',
  'customFields.list',
  'tasks.properties',
  'customFields.create',
  'customFields.update',
  'customFields.delete',
  'savedViews.list',
  'savedViews.create',
  'savedViews.update',
  'savedViews.delete',
  'tasks.load',
  'tasks.update',
  'projects.activity',
  'projects.workspace',
  'projects.instructions',
  'projects.openInstructions',
  'projects.memory',
  'projects.openMemory',
  'projects.useMyMemory',
  'projects.remember',
  'projects.runNotes',
  'projects.removeNote',
  'projects.editNote',
  'projects.memorySeen',
  'projects.sharedFolder',
  'projects.makeSharedFolder',
  'projects.setSharedFolder',
  'projects.repositoryInstructions',
  'projects.followRepository',
  'projects.useRepositoryFileOnly',
  'projects.instructionsFile',
  'projects.saveInstructionsFile',
  'projects.undoInstructionsFile',
  'repositories.cloneTarget',
  'repositories.clone',
  'repositories.cancelClone',
  'repositories.dismissClone',
  'repositories.clones',
  'projects.list',
  'projects.create',
  'projects.update',
  'projects.move',
  'projects.addFolder',
  'projects.removeFolder',
  'projects.delete',
  'capture.note',
  'shortcuts.list',
  'shortcuts.star',
  'shortcuts.opened',
  // Browsing history and bookmarks. `browserHistory.record` and
  // `browserHistory.recordIcon` stay in main, which alone sees what the tabs show.
  'browserHistory.list',
  'browserHistory.clear',
  'browserHistory.suggest',
  'browserHistory.newTab',
  'browserHistory.removeTopSite',
  'browserHistory.restoreTopSites',
  'bookmarks.list',
  'bookmarks.add',
  'bookmarks.remove',
  'tasks.mentions',
  'tasks.activity',
  'tasks.comments.add',
  'tasks.comments.edit',
  'tasks.comments.delete',
  'tasks.comments.restore',
  'tasks.markdown',
  'tasks.codeLinks',
  'timeEntries.list',
  'timeEntries.running',
  'timeEntries.start',
  'timeEntries.stop',
  'timeEntries.add',
  'timeEntries.update',
  'timeEntries.delete',
  'files.upload',
  'files.begin',
  'files.append',
  'files.finish',
  'files.cancel',
  'files.archive',
  'files.deleteForever',
  'links.preview',
  'clips.link',
  'clips.text',
  'projectFiles.list',
  'projectFiles.search',
  'projectFiles.searchText',
  'projectFiles.linkInPage',
  'projectFiles.searchSettings',
  'projectFiles.setSearchNewFolders',
  'projectFiles.setFolderSearch',
  'projectFiles.readAgain',
  'projectFiles.setLeftOut',
  'projectFiles.setGeneratedSearch',
  'projectFiles.leaveOut',
  'sharedFiles.list',
  'sharedFiles.seen',
  'sharedFiles.watch',
  'sharedFiles.newFolder',
  'sharedFiles.rename',
  'sharedFiles.copyIn',
  'sharedFiles.savePicture',
  'sharedFiles.delete',
  'sharedFiles.undoDelete',
  'sharedFiles.attach',
  'sharedFiles.setSearch',
  'ai.localServer',
  'ai.setLocalServer',
  'ai.removedKeys',
  'connections.list',
  'connections.rename',
  'connections.add',
  'connections.remove',
  'connections.status',
  'connections.test',
  'connections.installPlan',
  'connections.install',
  'connections.signIn',
  'connections.signInCode',
  'connections.signInStop',
  'connections.signOut',
  'identities.list',
  'identities.add',
  'identities.update',
  'identities.setDefault',
  'identities.remove',
  'identities.suggest',
  'identities.gitHubSignIn',
  'identities.gitHubSignInStop',
  'identities.gitHubSignOut',
  'comments.list',
  'comments.create',
  'comments.reply',
  'comments.resolve',
  'comments.delete',
  // Agent runs. `runs.watch` stays in main: it replaces the list of the
  // connection all windows share (see run-watch.ts).
  'runs.list',
  'runs.search',
  'runs.attention',
  'needsYou.count',
  'needsYou.markRead',
  'needsYou.list',
  'needsYou.answer',
  'needsYou.done',
  'needsYou.undone',
  'runs.get',
  'runs.models',
  'runs.cloudReadiness',
  'runs.pushForCloud',
  'runs.start',
  'runs.reply',
  'runs.sendInstructions',
  'runs.dismissInstructions',
  'runs.stop',
  'runs.answer',
  'runs.workingCopies',
  'runs.removeCopy',
  'runs.setCopyDays',
  'runs.review',
  'runs.makeTasks',
  'runs.accept',
  'runs.discard',
  'runs.keep',
  'runs.queueLimit',
  'runs.setQueueLimit',
  'runComments.list',
  'runComments.add',
  'runComments.edit',
  'runComments.delete',
  'runComments.send',
  'schedules.list',
  'schedules.create',
  'schedules.update',
  'schedules.setPaused',
  'schedules.delete',
  'prompts.list',
  'prompts.create',
  'prompts.rename',
  'prompts.delete',
  'conversations.list',
  'conversations.get',
  'conversations.send',
  'conversations.retry',
  'conversations.showAnswer',
  'conversations.stop',
  'conversations.rename',
  'conversations.move',
  'conversations.delete',
  'conversations.undo',
  'conversations.answerMemory',
  'conversations.saveToPage',
  'rewrite.start',
  'rewrite.stop',
  'memory.open',
  // `backups.restore` stays in main: it restarts the host and reloads every
  // window (see backups.ts). So does `backups.setPassphrase`: main keeps the
  // passphrase in the OS keychain (see backup-passphrase.ts).
  'backups.status',
  'backups.setFolder',
  'backups.setSharedFiles',
  'backups.run',
  'artifacts.list',
  'artifacts.setNetwork',
  'artifacts.rename',
  'artifacts.delete',
  'improve.status',
  'improve.setFolder',
  'improve.start',
  'calendars.list',
  'calendars.add',
  'calendars.update',
  'calendars.remove',
  'calendars.refresh',
  'calendars.events',
  'calendars.search',
  'calendars.event',
  'calendars.meetingNote',
  'calendars.alertSetting',
  'calendars.setAlertSetting',
  // `mail.connect`, `mail.unlock` and `mail.disconnect` stay in main: it
  // holds the app password (see mail/credentials.ts).
  'mail.status',
  'mail.list',
  'mail.search',
  'mail.get',
  'mail.conversation',
  'mail.sync',
  'mail.makeTask',
  'mail.triage',
  'mail.writeDraft',
  'mail.reply',
  'mail.saveDraft',
  'mail.move',
  'mail.undoMove',
  'mail.markUnread',
  'mail.unsubscribeOptions',
  'mail.unsubscribe',
  'mail.attachToPage',
  // Only the Send buttons of a reply and of a new mail call these, after
  // the user presses them twice.
  'mail.send',
  'mail.sendNew',
  'mail.drafts',
  'mail.saveNewDraft',
  'mail.deleteDraft',
  'mail.folders',
  'mail.openFolder',
  'mail.snooze',
  'mail.unsnooze',
  'mail.snoozed',
  'mail.scheduled',
  'mail.scheduleReply',
  'mail.scheduleNew',
  'mail.sendScheduled',
  'mail.unschedule',
  'diagnostics.list',
  // A window reports its own errors; the host redacts them.
  'diagnostics.record',
  'usage.totals',
  'usage.summary',
  'usage.prices',
  'usage.refreshPrices',
  'usage.outside',
  'usage.setOutside',
  'usage.limits',
  'usage.runLimit',
  'usage.plans',
  'usage.setPlan',
] as const;
export type RendererMethod = (typeof RENDERER_METHODS)[number];

function isRendererMethod(method: unknown): method is RendererMethod {
  return (RENDERER_METHODS as readonly unknown[]).includes(method);
}

/** The only host methods the quick capture window may call. */
const CAPTURE_METHODS = [
  'tasks.create',
  'capture.note',
  // A pasted picture, stored before the note that shows it.
  'files.upload',
  // For `#Name` in a task's or note's words, and `>` picking a page.
  'projects.list',
  'pages.list',
  // Its own errors, which the host redacts and rate-limits.
  'diagnostics.record',
] as const;
type CaptureMethod = (typeof CAPTURE_METHODS)[number];

function isCaptureMethod(method: unknown): method is CaptureMethod {
  return (CAPTURE_METHODS as readonly unknown[]).includes(method);
}

/**
 * Whether a frame may call `method`: an app window any renderer method, the
 * capture window only the capture methods, anything else nothing.
 */
export function mayCall(
  frame: 'app' | 'capture' | 'other',
  method: unknown,
): method is RendererMethod {
  if (frame === 'app') return isRendererMethod(method);
  if (frame === 'capture') return isCaptureMethod(method);
  return false;
}

/**
 * Every feature's part of `window.ariadne`, each declared with its channels
 * in its own module. A new feature adds one line here.
 */
const BRIDGE_PARTS = [
  hostApi,
  desktopApi,
  captureApi,
  themeApi,
  updateApi,
  browserApi,
  defaultBrowserApi,
  bookmarkImportApi,
  extensionsApi,
  backupApi,
  filesApi,
  csvApi,
  projectFilesApi,
  sharedFilesApi,
  mailApi,
  runNoticesApi,
  noticePauseApi,
  taskRemindersApi,
  meetingAlertsApi,
  helpApi,
  diagnosticsApi,
  appHistoryApi,
  appMenuApi,
  backgroundApi,
  resourcesApi,
] as const;

type Intersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

/** What the preload exposes to the renderer as `window.ariadne`. */
export type AriadneBridge = Intersection<
  ReturnType<(typeof BRIDGE_PARTS)[number]>
>;

/** Builds `window.ariadne` from every feature's part. */
export function createBridge(ipc: RendererIpc): AriadneBridge {
  const bridge: Partial<AriadneBridge> = {};
  for (const part of BRIDGE_PARTS) {
    const functions = part(ipc);
    for (const name of Object.keys(functions)) {
      if (Object.hasOwn(bridge, name))
        throw new Error(`Two bridge parts define ${name}`);
    }
    Object.assign(bridge, functions);
  }
  return bridge as AriadneBridge;
}
