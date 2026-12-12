import type { Task } from '@ariadne/contracts';
import { identitySetup } from '../identities/identity-setup.ts';
import type { Shell } from '../shell.ts';
import { setLinkSource, type LinkSource } from './link-names.ts';

/** Points the database views' link names at this window's shell. */
export function followLinkNames(shell: Shell): void {
  setLinkSource(shellLinks(shell));
}

/**
 * Where a window's relation and person chips find names and open links
 * (#1139): its page and task lists, its identities, and its own views.
 */
function shellLinks(shell: Shell): LinkSource {
  let index: { list: readonly Task[]; byId: Map<string, Task> } | undefined;
  /** Tasks by id, made again when the task list is replaced. */
  const tasksById = () => {
    if (index?.list !== shell.taskList) {
      index = {
        list: shell.taskList,
        byId: new Map(shell.taskList.map((task) => [task.id, task])),
      };
    }
    return index.byId;
  };
  return {
    pages: () => shell.pages,
    tasks: () => shell.taskList,
    projects: () => shell.projects,
    page: (id) => shell.pagesById.get(id),
    task: (id) => tasksById().get(id),
    tasksReady: () => shell.tasksReady,
    identities: () =>
      new Map(identitySetup()?.identities.map((i) => [i.id, i.name]) ?? []),
    openPage: (id) => shell.leaveForPage(id),
    openTask: (id) => shell.showTasks(id),
  };
}
