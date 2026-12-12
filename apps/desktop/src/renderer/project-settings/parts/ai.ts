import { claudeModelList } from '../../claude-models.ts';
import { projectIdentityField } from '../../identities/project-identity-field.ts';
import { latestAnswer } from '../../latest-answer.ts';
import type { ProjectChanges, ProjectSettingsGroup } from '../group.ts';
import { projectAiField } from './ai-field.ts';
import { settingRow } from '../setting-row.ts';
import type { Picker } from '../../picker/picker.ts';

/** The identity picker, labelled. */
function identityRow(picker: Picker): HTMLElement {
  picker.id = 'project-settings-identity';
  return settingRow(
    picker,
    'Identity',
    'Runs and the assistant here sign in with its connections. Set identities up in Settings › Identities.',
  );
}

/**
 * The AI model the assistant and Mail start with in a project, and the
 * identity its runs and replies sign in as.
 */
export const aiGroup: ProjectSettingsGroup = {
  id: 'ai',
  title: 'AI and identity',
  settings: [
    {
      label: 'Project AI model',
      help: 'The model Mail, Ask AI and the assistant start with in the project.',
      keywords: ['model', 'claude', 'codex', 'gemini', 'local'],
      anchor: 'project-settings-model',
    },
    {
      label: 'Project identity',
      help: 'Whose accounts the project’s runs and replies sign in with.',
      keywords: ['account', 'work', 'personal', 'sign in', 'github'],
      anchor: 'project-settings-identity',
    },
  ],
  mount(context) {
    /** The local server's models, for the AI model field. */
    let localModels: readonly string[] = [];
    const localLists = latestAnswer();
    /** Claude Code's models, as the user's Claude Code lists them. */
    const claudeModels = claudeModelList(context.api, context.redraw);

    function loadLocalModels(): void {
      const asked = localLists.ask();
      context.api.call('ai.localServer').then(
        ({ models }) => {
          if (asked.stale()) return;
          localModels = models;
          context.redraw();
        },
        () => {
          // The field still offers every other provider; Settings › AI says what failed.
        },
      );
    }

    return {
      draw(project) {
        const save = (changes: ProjectChanges) =>
          context.save(project.id, changes).catch((error: unknown) => {
            context.onError(error);
            // The field shows the stored value again.
            throw error;
          });
        return [
          projectAiField(
            project,
            (ai) => save({ ai }),
            localModels,
            claudeModels.models(),
          ),
          identityRow(
            projectIdentityField(project, (identityId) => save({ identityId })),
          ),
        ];
      },
      show() {
        loadLocalModels();
        claudeModels.load();
      },
      hide() {
        localLists.drop();
        claudeModels.drop();
      },
    };
  },
};
