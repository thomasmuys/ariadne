import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import {
  createPropertyBlock,
  type PropertyBlock,
} from '../../databases/property-block.ts';
import { el } from '../../dom.ts';
import type { ShowNotice } from '../../notice.ts';

/*
 * The open task's properties (#1162): the same block a database row's page
 * shows, since a project's tasks are a database whose id is the project's.
 * Values, Add a property and each property's menu work as on a row; only
 * the types tasks can have are offered.
 */

export interface TaskPropertiesOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openWebLink'>;
  showError(error: unknown): void;
  notify: ShowNotice;
  /** Takes the keyboard when Escape leaves the block. */
  onLeave(): void;
}

export interface TaskProperties {
  readonly element: HTMLElement;
  readonly block: PropertyBlock;
  /**
   * Shows `task`'s properties, reading them again when it changed since
   * (a value set in the table or by an agent); hides them for none.
   */
  show(task: Task | undefined): void;
  /** Reads the shown task's properties again, after a reconnect. */
  refresh(): void;
}

export function createTaskProperties(
  options: TaskPropertiesOptions,
): TaskProperties {
  const element = el('section', {
    className: 'row-properties task-properties',
  });
  element.setAttribute('aria-label', 'Properties');
  const block = createPropertyBlock({
    root: element,
    api: options.api,
    showError: options.showError,
    notify: options.notify,
    onLeave: options.onLeave,
    ofTasks: true,
  });
  /** The task shown and when it last changed, as last drawn. */
  let seen: { id: string; updatedAt: string } | undefined;

  return {
    element,
    block,
    show(task) {
      // A task in no project has no properties; its block stays hidden.
      const row =
        task?.projectId != null
          ? { id: task.id, databaseId: task.projectId }
          : undefined;
      const changed =
        task !== undefined &&
        seen?.id === task.id &&
        seen.updatedAt !== task.updatedAt;
      seen = task && { id: task.id, updatedAt: task.updatedAt };
      block.show(row);
      if (changed && row) block.reload();
    },
    refresh: () => block.reload(),
  };
}
