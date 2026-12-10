import type { LabelNames } from '../markdown/tasks-block.ts';
import type { TaskStore } from './store.ts';
import { foldName } from './store/labels.ts';

/**
 * The workspace's task labels both ways, for tasks blocks in Markdown
 * (`label=Bug`). Names match as `findLabel` matches them. The labels are read
 * once, on first use, so a page without a named label never loads them.
 */
export function labelNames(tasks: Pick<TaskStore, 'labels'>): LabelNames {
  let loaded:
    { ids: Map<string, string>; names: Map<string, string> } | undefined;
  const load = () => {
    if (!loaded) {
      const labels = tasks.labels();
      loaded = {
        ids: new Map(labels.map((label) => [foldName(label.name), label.id])),
        names: new Map(labels.map((label) => [label.id, label.name])),
      };
    }
    return loaded;
  };
  return {
    idOf: (name) => load().ids.get(foldName(name)),
    nameOf: (id) => load().names.get(id),
  };
}
