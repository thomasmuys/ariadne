/**
 * What the assistant and agents can do of everything the app can do (#1097).
 *
 * Every RPC method in contracts is a door into the host. Each one is listed
 * here once, saying how AI gets through the same door:
 *
 * - `tools(...)`: the MCP tools that do it (`workspaceServer`, `mcp.ts`).
 * - `gap(why)`: a user action AI can't do yet. Add a tool, or keep the gap
 *   and list it in the area's depth epic. A tool for one item covers the
 *   action for many (bulk speed is tracked in issues, not here).
 * - `userOnly(why)`: kept from AI on purpose: credentials, sending mail,
 *   approving an agent's own work, steps that can't be undone, settings.
 * - `plumbing(why)`: not an action of its own (sync, events, uploads in
 *   parts, the AI features themselves).
 *
 * `coverage.test.ts` fails when a method is missing here or a named tool
 * does not exist, so a new feature says from its first pull request
 * whether AI can use it.
 */

import type { RpcMethods } from '@ariadne/contracts';

export type Reach =
  | { kind: 'tools'; tools: readonly string[] }
  | { kind: 'gap'; why: string }
  | { kind: 'userOnly'; why: string }
  | { kind: 'plumbing'; why: string };

const tools = (...names: string[]): Reach => ({ kind: 'tools', tools: names });
const gap = (why: string): Reach => ({ kind: 'gap', why });
const userOnly = (why: string): Reach => ({ kind: 'userOnly', why });
const plumbing = (why: string): Reach => ({ kind: 'plumbing', why });

const SYNC = plumbing('editor sync, events or loading for a view');
const UNDO = plumbing('the undo of another call');
const AI = plumbing('is itself an AI feature');
const SETTING = userOnly('a setting the user changes in Settings');
const SIGN_IN = userOnly('credentials and sign-in');
const FOR_GOOD = userOnly('deletes for good: cannot be undone');
const SENDS = userOnly('sends mail: the user sends what AI drafts');

export const AI_COVERAGE: Record<keyof typeof RpcMethods, Reach> = {
  health: plumbing('host status'),

  'settings.get': tools('get_settings'),
  'settings.change': tools('change_setting'),
  // Pages
  'pages.list': tools('list_pages'),
  'pages.create': tools('create_page'),
  'pages.createFromTemplate': gap('create a page from a template'),
  'pages.setDatabase': gap('turn a page into a database'),
  'pages.setTemplate': gap('mark a page as a template'),
  'pages.rename': tools('rename_page'),
  'pages.setIcon': gap('set a page icon'),
  'pages.move': tools('move_page'),
  'pages.duplicate': tools('duplicate_page'),
  'pages.undoDuplicate': UNDO,
  'pages.delete': tools('delete_page'),
  'pages.listTrash': gap('see the page trash'),
  'pages.untrash': gap('restore a page from the trash'),
  'pages.deleteForever': FOR_GOOD,
  'pages.emptyTrash': FOR_GOOD,
  'pages.load': tools('read_page'),
  'pages.update': tools('append_to_page', 'replace_in_page'),
  'pages.watch': SYNC,
  'pages.search': tools('search_pages'),
  'pages.links': tools('page_links'),
  'pages.history': gap('list a page’s versions'),
  'pages.version': gap('read an earlier version of a page'),
  'pages.restore': gap('restore an earlier version of a page'),
  'backlinks.list': tools('page_links', 'page_mentions'),
  'backlinks.mentions': tools('page_mentions'),
  'backlinks.link': tools('link_mention'),
  'backlinks.undoLink': UNDO,
  'daily.list': gap('list daily notes'),
  'daily.open': gap('open or create today’s daily note'),
  'capture.note': tools('create_page', 'append_to_page'),
  'clips.link': tools('read_tab', 'create_page'),
  'clips.text': tools('read_tab', 'create_page'),
  'links.preview': SYNC,
  'shortcuts.list': gap('read the starred pages'),
  'shortcuts.star': gap('star a page'),
  'shortcuts.opened': SYNC,
  'sample.get': plumbing('the sample workspace'),
  'sample.add': SETTING,
  'sample.remove': SETTING,
  'comments.list': tools('list_comments'),
  'comments.create': tools('add_comment'),
  'comments.reply': tools('reply_to_comment'),
  'comments.resolve': tools('resolve_comment'),
  'comments.delete': gap('delete a page comment'),

  // Files
  'files.upload': gap('add a file from disk to a page'),
  'files.begin': plumbing('an upload in parts'),
  'files.append': plumbing('an upload in parts'),
  'files.finish': plumbing('an upload in parts'),
  'files.cancel': plumbing('an upload in parts'),
  'files.info': SYNC,
  'files.read': gap('read a stored file’s text (a PDF in a page)'),
  'files.archive': gap('browse the file archive'),
  'files.deleteForever': FOR_GOOD,

  // Tasks
  'tasks.search': tools('search_tasks'),
  'tasks.list': tools('list_tasks'),
  'tasks.create': tools('create_task'),
  'tasks.rename': tools('update_task'),
  'tasks.move': tools('update_task'),
  'tasks.setFields': tools('update_task'),
  'tasks.takeReminders': SYNC,
  'tasks.nextReminder': SYNC,
  'tasks.setBlock': tools('update_task'),
  'tasks.delete': tools('delete_task'),
  'tasks.load': tools('read_task'),
  'tasks.update': gap('edit a task’s description'),
  'tasks.markdown': tools('read_task'),
  'tasks.mentions': tools('read_task'),
  'tasks.codeLinks': gap('list a task’s linked branches and pull requests'),
  'tasks.changeMany': tools('update_task'),
  'tasks.undoMany': UNDO,
  'tasks.deleteMany': tools('delete_task'),
  'tasks.planToday': tools('plan_today', 'remove_from_today'),
  'tasks.activity': tools('read_task_activity'),
  'tasks.comments.add': tools('add_task_comment'),
  'tasks.comments.edit': tools('edit_task_comment'),
  'tasks.comments.delete': tools('delete_task_comment'),
  'tasks.comments.restore': UNDO,
  'tasks.listTrash': gap('see the task trash'),
  'tasks.untrash': gap('restore a task from the trash'),
  'tasks.deleteForever': FOR_GOOD,
  'tasks.emptyTrash': FOR_GOOD,
  'taskLabels.list': gap('list task labels'),
  'taskLabels.create': gap('create a label'),
  'taskLabels.update': gap('rename or recolour a label'),
  'taskLabels.delete': gap('delete a label'),
  'sprints.list': gap('list sprints'),
  'sprints.create': gap('create a sprint'),
  'sprints.update': gap('change a sprint'),
  'sprints.close': gap('close a sprint'),
  'sprints.delete': gap('delete a sprint'),
  'customFields.list': tools('list_task_fields'),
  'tasks.properties': tools('list_task_fields'),
  'customFields.create': gap('add a custom task field'),
  'customFields.update': gap('change a custom task field'),
  'customFields.delete': gap('delete a custom task field'),
  'savedViews.list': gap('list saved task views'),
  'savedViews.create': gap('save a task view'),
  'savedViews.update': gap('change a saved task view'),
  'savedViews.delete': gap('delete a saved task view'),
  'timeEntries.list': gap('read time tracked on tasks'),
  'timeEntries.running': gap('see the running timer'),
  'timeEntries.start': gap('start a timer on a task'),
  'timeEntries.stop': gap('stop the timer'),
  'timeEntries.add': gap('log time on a task'),
  'timeEntries.update': gap('change a time entry'),
  'timeEntries.delete': gap('delete a time entry'),

  // Databases
  'databases.row': tools('read_page'),
  'databases.rowVersion': SYNC,
  'databases.setValue': tools('update_rows'),
  'databases.addProperty': tools('add_property'),
  'databases.addChoice': tools('update_rows', 'add_property'),
  'databases.changeProperty': tools('change_property'),
  'databases.previewRetype': SYNC,
  'databases.duplicateProperty': gap('duplicate a property'),
  'databases.moveProperty': gap('reorder properties'),
  'databases.deleteProperty': tools('delete_property'),
  'databases.restoreProperty': UNDO,
  'databases.table': tools('get_database', 'query_database'),
  'databases.properties': tools('get_database'),
  'databases.rows': SYNC,
  'databases.setMany': tools('update_rows'),
  'databases.undoSetMany': UNDO,
  'databases.duplicateRows': gap('duplicate rows'),
  'databases.trashRows': tools('delete_page'),
  'databases.restoreRows': UNDO,
  'databases.covers': SYNC,
  'databases.people': tools('list_people'),
  'databases.templates': tools('get_database'),
  'databases.newRow': tools('add_row_from_template'),
  'databases.createTemplate': tools('create_template'),
  'databases.setDefaultTemplate': tools('set_default_template'),
  'databases.duplicate': tools('duplicate_database'),
  'databases.previewCsv': tools('import_csv'),
  'databases.importCsv': tools('import_csv'),
  'databases.exportCsv': tools('export_csv'),
  'databases.views': tools('get_database'),
  'databases.createView': tools('create_view'),
  'databases.updateView': gap('change a view’s filters, sorts or layout'),
  'databases.duplicateView': gap('duplicate a view'),
  'databases.moveView': gap('reorder views'),
  'databases.deleteView': gap('delete a view'),
  'databases.restoreView': UNDO,

  // Projects
  'projects.list': tools('list_projects', 'find_project'),
  'projects.create': tools('create_project'),
  'projects.update': tools('update_project', 'archive_project'),
  'projects.move': tools('move_project'),
  'projects.addFolder': userOnly('grants access to a folder on disk'),
  'projects.removeFolder': SETTING,
  'projects.delete': gap('delete a project'),
  'projects.activity': tools('read_project_activity'),
  'projects.workspace': gap(
    "see a project's workspace: its folders, repositories and branches (#1085)",
  ),
  // Chats and runs get the instructions in their prompts, and agents read
  // the page with read_page; only the user writes it (`userOnly` in mcp.ts).
  'projects.instructions': plumbing('the Instructions page’s size counter'),
  'projects.openInstructions': userOnly(
    'every later chat and run follows the Instructions page: only the user writes it',
  ),
  // Chats get the followed repositories' files in their prompts; agents in
  // runs read them on their own. Following one is the user's trust in it.
  'projects.repositoryInstructions': plumbing(
    'the repository instructions list in Settings and on project home',
  ),
  'projects.followRepository': userOnly(
    'deciding to follow a repository’s files is the user’s trust in them',
  ),
  'projects.useRepositoryFileOnly': userOnly(
    'decides which instructions every later chat and run follows',
  ),
  // Cloning works as the project's identity into a folder on the computer;
  // agents clone with their own tools in their run's folder (#1085).
  'repositories.clone': gap('clone a repository into a project'),
  'repositories.cloneTarget': plumbing('the Add repository… dialog’s folder'),
  'repositories.cancelClone': plumbing('stops a clone the user started'),
  'repositories.dismissClone': plumbing('clears an ended clone from the list'),
  'repositories.clones': SYNC,
  'projects.instructionsFile': plumbing('the Save as AGENTS.md… confirm'),
  'projects.saveInstructionsFile': userOnly(
    'agents edit AGENTS.md with their own tools; this saves the user’s page there',
  ),
  'projects.undoInstructionsFile': plumbing('Undo after Save as AGENTS.md…'),
  // Chats and runs get both Memory pages in their prompts, and agents read
  // the page with read_page. The chat suggests facts (suggest_memory);
  // agents save notes with remember (#1076).
  'projects.memory': plumbing('the Memory tile and Settings › Projects'),
  'projects.openMemory': plumbing('opens the project’s Memory page'),
  'projects.useMyMemory': SETTING,
  'projects.remember': tools('remember'),
  'projects.runNotes': SYNC,
  'projects.removeNote': UNDO,
  'projects.editNote': tools('replace_in_page'),
  'projects.memorySeen': plumbing('marks agents’ notes as seen'),
  // Agents see the path in list_projects and work in it; making or
  // choosing a folder on the user's disk is theirs to decide.
  'projects.sharedFolder': tools('list_projects', 'find_project'),
  'projects.makeSharedFolder': SETTING,
  'projects.setSharedFolder': SETTING,
  // Agents and the chat list, read, write text files, make folders and
  // rename with the shared file tools (#1183). Copying files in from the
  // disk and Delete (to the system trash, which only main reaches) are gaps.
  'sharedFiles.list': tools('list_shared_files'),
  'sharedFiles.seen': SYNC,
  'sharedFiles.watch': SYNC,
  'sharedFiles.newFolder': tools('new_shared_folder'),
  'sharedFiles.rename': tools('rename_shared_file'),
  'sharedFiles.copyIn': gap('copy files from the computer into shared files'),
  'sharedFiles.savePicture': plumbing(
    'a pasted picture, added as copyIn adds files',
  ),
  'sharedFiles.delete': gap('move shared files to the trash'),
  'sharedFiles.undoDelete': UNDO,
  'sharedFiles.takeDeleted': plumbing(
    'main moving a delete to the system trash',
  ),
  'sharedFiles.trashFailed': plumbing(
    'main moving a delete to the system trash',
  ),
  'sharedFiles.attach': plumbing(
    'attaches a shared file to the user’s question; AI reads one with read_shared_file',
  ),
  'sharedFiles.setSearch': SETTING,
  'projectFiles.list': gap('list the files in a linked folder'),
  'projectFiles.search': tools('search_project_files'),
  'projectFiles.searchText': tools('search_project_files'),
  'projectFiles.searchSettings': SETTING,
  'projectFiles.setSearchNewFolders': SETTING,
  'projectFiles.setFolderSearch': SETTING,
  'projectFiles.readAgain': SETTING,
  'projectFiles.setLeftOut': SETTING,
  'projectFiles.setGeneratedSearch': SETTING,
  'projectFiles.leaveOut': SETTING,
  'projectFiles.linkInPage': gap('link a file from a linked folder in a page'),
  'projectFiles.locate': plumbing('shows a file in the system’s file manager'),
  'search.meaning': tools('search_by_meaning'),

  // Needs you
  'needsYou.list': tools('needs_you'),
  'needsYou.count': SYNC,
  'needsYou.answer': userOnly('only the user answers an agent’s question'),
  'needsYou.markRead': SYNC,
  'needsYou.done': userOnly('the user’s own list of what waits on them'),
  'needsYou.undone': userOnly('the user’s own list of what waits on them'),
  'needsYou.history': SYNC,

  // Agent runs
  'runs.list': tools('find_runs'),
  'runs.attention': SYNC,
  'runs.get': gap('read a run’s messages and changes'),
  'runs.models': SYNC,
  'runs.start': gap('start an agent run'),
  'runs.cloudReadiness': SYNC,
  'runs.pushForCloud': userOnly('pushes the user’s branch to GitHub'),
  'runs.reply': gap('answer a running agent with a message'),
  'runs.sendInstructions': gap(
    'send a working run its project’s instructions as they are now',
  ),
  'runs.dismissInstructions': plumbing(
    'hides the offer to send changed instructions in the run’s header',
  ),
  'runs.stop': gap('stop an agent run'),
  'runs.answer': userOnly('answers an agent’s permission question'),
  'runs.workingCopies': tools('list_working_copies'),
  'runs.removeCopy': tools('remove_working_copy'),
  'runs.setCopyDays': SETTING,
  'runs.review': userOnly('the user reviews an agent’s changes'),
  'runs.accept': userOnly('the user accepts an agent’s changes'),
  'runs.keep': userOnly('the user keeps an agent’s changes'),
  'runs.discard': userOnly('the user discards an agent’s changes'),
  'runs.queueLimit': SETTING,
  'runs.setQueueLimit': SETTING,
  'runs.watch': SYNC,
  'runs.search': tools('find_runs'),
  'runs.makeTasks': tools('create_task'),
  'runComments.list': gap('read comments on a run’s changes'),
  'runComments.add': gap('comment on a run’s changes'),
  'runComments.edit': gap('edit a comment on a run’s changes'),
  'runComments.delete': gap('delete a comment on a run’s changes'),
  'runComments.send': gap('send review comments to the agent'),
  'schedules.list': gap('list scheduled runs'),
  'schedules.create': gap('schedule an agent run'),
  'schedules.update': gap('change a schedule'),
  'schedules.setPaused': gap('pause or resume a schedule'),
  'schedules.delete': gap('delete a schedule'),
  'prompts.list': gap('list saved prompts'),
  'prompts.create': gap('save a prompt'),
  'prompts.rename': gap('rename a saved prompt'),
  'prompts.delete': gap('delete a saved prompt'),
  'improve.status': AI,
  'improve.setFolder': SETTING,
  'improve.start': AI,

  // The assistant itself
  'conversations.list': tools('find_conversations'),
  'conversations.search': tools('find_conversations'),
  'conversations.get': gap('read a past conversation in full'),
  'conversations.send': AI,
  'conversations.retry': AI,
  'conversations.showAnswer': AI,
  'conversations.stop': AI,
  'conversations.move': tools('move_conversation'),
  'conversations.rename': gap('rename a conversation'),
  'conversations.delete': gap('delete a conversation'),
  'conversations.undo': UNDO,
  'conversations.answerMemory': userOnly('the user decides what is remembered'),
  'conversations.saveToPage': tools('create_page'),
  'rewrite.start': AI,
  'rewrite.stop': AI,
  'memory.open': SYNC,
  'artifacts.list': tools('list_artifacts'),
  'artifacts.get': tools('read_artifact'),
  'artifacts.setNetwork': userOnly('lets an artifact reach the network'),
  'artifacts.rename': gap('rename an artifact'),
  'artifacts.delete': gap('delete an artifact'),

  // Mail
  'mail.status': SYNC,
  'mail.list': tools('list_mail'),
  'mail.conversation': tools('read_mail', 'mark_mail_read'),
  'mail.search': tools('search_mail'),
  'mail.get': tools('read_mail', 'mark_mail_read'),
  'mail.sync': SYNC,
  'mail.triage': AI,
  'mail.writeDraft': AI,
  'mail.reply': SENDS,
  'mail.saveDraft': tools('draft_mail_reply'),
  'mail.send': SENDS,
  'mail.sendNew': SENDS,
  'mail.makeTask': tools('create_task'),
  'mail.move': tools('move_mail', 'archive_mail', 'delete_mail'),
  'mail.undoMove': UNDO,
  'mail.markUnread': tools('mark_mail_unread'),
  'mail.connect': SIGN_IN,
  'mail.unlock': SIGN_IN,
  'mail.disconnect': SIGN_IN,
  'mail.readAttachment': gap('read a mail attachment'),
  'mail.attachToPage': gap('save a mail attachment to a page'),
  'mail.drafts': gap('list mail drafts'),
  'mail.saveNewDraft': tools('draft_new_mail'),
  'mail.deleteDraft': gap('delete a mail draft'),
  'mail.folders': tools('list_mail_folders'),
  'mail.openFolder': tools('list_mail'),
  'mail.snooze': tools('snooze_mail'),
  'mail.unsnooze': tools('unsnooze_mail'),
  'mail.snoozed': tools('list_mail_for_later'),
  'mail.scheduled': tools('list_mail_for_later'),
  'mail.scheduleReply': SENDS,
  'mail.scheduleNew': SENDS,
  'mail.sendScheduled': SENDS,
  'mail.unschedule': gap('cancel a scheduled mail'),
  'mail.unsubscribeOptions': tools('list_mail_unsubscribe'),
  'mail.unsubscribe': tools('unsubscribe_mail'),

  // Calendar
  'calendars.list': gap('list the user’s calendars'),
  'calendars.add': SETTING,
  'calendars.update': SETTING,
  'calendars.remove': SETTING,
  'calendars.refresh': SYNC,
  'calendars.events': tools('list_upcoming', 'list_calendar_events'),
  'calendars.event': tools('read_calendar_event'),
  'calendars.meetingNote': gap('open or create an event’s meeting note'),
  'calendars.alertSetting': tools('get_meeting_alert'),
  'calendars.setAlertSetting': tools('set_meeting_alert'),
  'calendars.takeAlerts': SYNC,

  // Browser
  'browser.serve': plumbing('the app serves agents’ tab calls'),
  'browser.answer': plumbing('the app serves agents’ tab calls'),
  'browserHistory.record': SYNC,
  'browserHistory.list': gap('search browsing history'),
  'browserHistory.clear': FOR_GOOD,
  'browserHistory.suggest': SYNC,
  'browserHistory.newTab': SYNC,
  'browserHistory.removeTopSite': gap('remove a top site'),
  'browserHistory.restoreTopSites': gap('restore top sites'),
  'browserHistory.recordIcon': SYNC,
  'bookmarks.list': gap('list bookmarks'),
  'bookmarks.add': gap('add a bookmark'),
  'bookmarks.import': SETTING,
  'bookmarks.remove': gap('remove a bookmark'),

  // Settings, accounts and the app
  'ai.localServer': SETTING,
  'ai.setLocalServer': SETTING,
  'ai.removedKeys': SETTING,
  'connections.status': SIGN_IN,
  'connections.test': SIGN_IN,
  'connections.list': SIGN_IN,
  'connections.rename': SIGN_IN,
  'connections.add': SIGN_IN,
  'connections.remove': SIGN_IN,
  'connections.signIn': SIGN_IN,
  'connections.signInCode': SIGN_IN,
  'connections.signInStop': SIGN_IN,
  'connections.signOut': SIGN_IN,
  'connections.installPlan': SETTING,
  'connections.install': SETTING,
  'identities.list': SIGN_IN,
  'identities.add': SIGN_IN,
  'identities.update': SIGN_IN,
  'identities.suggest': SIGN_IN,
  'identities.setDefault': SIGN_IN,
  'identities.remove': SIGN_IN,
  'identities.gitHubSignIn': SIGN_IN,
  'identities.gitHubSignInStop': SIGN_IN,
  'identities.gitHubSignOut': SIGN_IN,
  'backups.status': SETTING,
  'backups.setFolder': SETTING,
  'backups.setSharedFiles': SETTING,
  'backups.run': userOnly('backs up the workspace to the user’s folder'),
  'backups.setPassphrase': SIGN_IN,
  'backups.restore': userOnly('replaces the whole workspace'),
  'diagnostics.list': tools('recent_diagnostics'),
  'diagnostics.record': SYNC,
  'resources.now': SYNC,
  'usage.totals': gap('read AI usage'),
  'usage.prices': SETTING,
  'usage.refreshPrices': SETTING,
  'usage.summary': tools('usage_summary'),
  'usage.outside': SETTING,
  'usage.setOutside': SETTING,
  'usage.limits': tools('usage_limits'),
  'usage.runLimit': SETTING,
  'usage.plans': SETTING,
  'usage.setPlan': SETTING,
};

/** How many user actions AI can do, and how many it can't yet. */
export function coverage(): { covered: number; gaps: number } {
  const reaches = Object.values(AI_COVERAGE);
  return {
    covered: reaches.filter((reach) => reach.kind === 'tools').length,
    gaps: reaches.filter((reach) => reach.kind === 'gap').length,
  };
}
