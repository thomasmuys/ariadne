import type { AiChoice, Project, RunModel } from '@ariadne/contracts';
import { onConnectionNames } from '../../connection-names.ts';
import { createPicker } from '../../picker/picker.ts';
import { choiceFrom, choiceValue, modelChoices } from '../../project-ai.ts';
import { settingRow } from '../setting-row.ts';

/**
 * A project's AI model field in Settings › Projects. A pick commits at
 * once, so it saves on change; a failed save shows the stored model again.
 */
export function projectAiField(
  project: Project,
  save: (ai: AiChoice | null) => Promise<unknown>,
  /** The models the local server listed. */
  localModels: readonly string[] = [],
  /** The models Claude Code listed; the current family when left out. */
  claudeModels?: readonly RunModel[],
): HTMLElement {
  const picker = createPicker({ className: 'field project-ai-model' });
  picker.id = 'project-settings-model';
  picker.dataset.focusKey = `${project.id}:ai`;
  const fill = (choice: AiChoice | null) => {
    picker.setChoices([
      { value: '', text: 'Last one used' },
      ...modelChoices(choice, localModels, claudeModels),
    ]);
    picker.value = choice ? choiceValue(choice) : '';
  };
  fill(project.ai);
  // The view draws a new field on its next redraw; until then this one
  // follows renamed connections, and lets go once it is gone.
  const stop = onConnectionNames(() => {
    if (!picker.isConnected) stop();
    else fill(choiceFrom(picker.value));
  });
  picker.addEventListener('change', () => {
    void save(choiceFrom(picker.value)).catch(() => fill(project.ai));
  });
  return settingRow(
    picker,
    'AI model',
    'Mail and the assistant start with it here. Claude models use your Claude subscription.',
  );
}
