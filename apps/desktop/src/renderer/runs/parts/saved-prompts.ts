import type { SavedPrompt } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { createEditPromptsDialog } from './edit-prompts-dialog.ts';
import { createSavePromptDialog } from './save-prompt-dialog.ts';
import { latestAnswer } from '../../latest-answer.ts';

/**
 * The saved prompts the run forms offer, and the dialogs that save, rename
 * and delete them. Both forms share one list and one pair of dialogs.
 */
export interface SavedPrompts {
  /** Every saved prompt, by name, as last loaded. */
  readonly items: readonly SavedPrompt[];
  /** The dialogs, for the view to place. */
  readonly elements: readonly HTMLElement[];
  /** Loads the list again; the newest answer wins. */
  load(): void;
  /** Runs after each load that changed the list. */
  onChange(listener: () => void): void;
  /** Opens Save as prompt for `text`. */
  save(text: string, projectId: string | undefined, opener: HTMLElement): void;
  /** Opens Edit prompts. */
  edit(opener: HTMLElement): void;
  /** The view is left: closes the dialogs and drops loads on their way. */
  cancel(): void;
}

type PromptsContext = Pick<
  RunsContext,
  'api' | 'projects' | 'onNotice' | 'onError' | 'connected'
>;

export function createSavedPrompts(context: PromptsContext): SavedPrompts {
  let items: readonly SavedPrompt[] = [];
  /** Every load asks anew; leaving the view drops it. */
  const lists = latestAnswer();
  const listeners = new Set<() => void>();
  const saveDialog = createSavePromptDialog(context);
  const editDialog = createEditPromptsDialog({
    api: context.api,
    projects: context.projects,
    prompts: () => items,
  });

  return {
    get items() {
      return items;
    },
    elements: [saveDialog.element, editDialog.element],
    load() {
      const mine = lists.ask();
      context.api.call('prompts.list').then((loaded) => {
        if (mine.stale()) return;
        items = loaded;
        editDialog.render();
        for (const listener of listeners) listener();
      }, context.onError);
    },
    onChange(listener) {
      listeners.add(listener);
    },
    save: (text, projectId, opener) => saveDialog.open(text, projectId, opener),
    edit: (opener) => editDialog.open(opener),
    cancel() {
      lists.drop();
      saveDialog.close();
      editDialog.close();
    },
  };
}
