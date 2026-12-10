import type { RpcMethodName } from '@ariadne/contracts';
import type { CodeLinks } from '../code-links.ts';
import type { PageStore } from '../pages.ts';
import type { RpcHandlers } from '../rpc.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import type { TaskStore } from './store.ts';
import type { TimeEntryStore } from './time.ts';

type TaskMethod = Extract<
  RpcMethodName,
  | `tasks.${string}`
  | `taskLabels.${string}`
  | `sprints.${string}`
  | `timeEntries.${string}`
>;

/**
 * The `tasks.*`, `taskLabels.*`, `sprints.*` and `timeEntries.*` RPC
 * methods: thin adapters over the task, sprint and time entry stores.
 */
export function taskHandlers<C>({
  tasks,
  time,
  pages,
  codeLinks,
}: {
  tasks: TaskStore;
  time: TimeEntryStore;
  pages: Pick<PageStore, 'list' | 'taskMentions'>;
  codeLinks: Pick<CodeLinks, 'forTask'>;
}): Pick<RpcHandlers<C>, TaskMethod> {
  return {
    'tasks.list': () => tasks.list(),
    'tasks.create': (
      { title, status, kind, parentId, projectId },
      connection,
    ) => tasks.create(title, status, connection, { kind, parentId, projectId }),
    'tasks.rename': ({ id, title }, connection) =>
      tasks.rename(id, title, connection),
    'tasks.move': ({ id, status, index, subtasks }, connection) =>
      tasks.move(id, { status, index, subtasks }, connection),
    'tasks.setFields': ({ id, ...fields }, connection) =>
      tasks.setFields(id, fields, connection),
    'tasks.delete': ({ id }, connection) => ({
      deleted: tasks.delete(id, connection),
    }),
    'tasks.load': ({ id }) => ({
      state: Buffer.from(tasks.load(id)).toString('base64'),
    }),
    'tasks.update': ({ id, update }, connection) => ({
      updatedAt: tasks.applyUpdate(
        id,
        Buffer.from(update, 'base64'),
        connection,
      ),
    }),
    'tasks.mentions': ({ id }) => pages.taskMentions(id),
    'tasks.markdown': ({ id }) => ({
      markdown: storedMarkdown(tasks.load(id), { pages, tasks }),
    }),
    'tasks.codeLinks': ({ id, source }) => codeLinks.forTask(id, source),
    'taskLabels.list': () => tasks.labels(),
    'taskLabels.create': ({ name, color }, connection) =>
      tasks.createLabel(name, color, connection),
    'taskLabels.update': ({ id, ...fields }, connection) =>
      tasks.updateLabel(id, fields, connection),
    'taskLabels.delete': ({ id }, connection) => ({
      deleted: tasks.deleteLabel(id, connection),
    }),
    'sprints.list': () => tasks.sprints.list(),
    'sprints.create': (fields, connection) =>
      tasks.sprints.create(fields, connection),
    'sprints.update': ({ id, ...fields }, connection) =>
      tasks.sprints.update(id, fields, connection),
    'sprints.close': ({ id, carryTo }, connection) =>
      tasks.sprints.close(id, carryTo, connection),
    'sprints.delete': ({ id }, connection) => ({
      deleted: tasks.sprints.delete(id, connection),
    }),
    'timeEntries.list': ({ taskId }) => time.list(taskId),
    'timeEntries.running': () => time.running(),
    'timeEntries.start': ({ taskId }) => time.start(taskId),
    'timeEntries.stop': ({ id }) => time.stop(id),
    'timeEntries.add': ({ taskId, ...times }) => time.add(taskId, times),
    'timeEntries.update': ({ id, ...times }) => time.update(id, times),
    'timeEntries.delete': ({ id }) => ({ deleted: time.delete(id) }),
  };
}
