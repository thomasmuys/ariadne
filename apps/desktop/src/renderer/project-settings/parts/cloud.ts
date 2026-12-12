import type { CloudHarness, Project } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import type { ProjectSettingsGroup } from '../group.ts';

/** Each agent's tick, the field it is kept in and what it is called. */
const TICKS: readonly {
  harness: CloudHarness;
  field: 'cloudRuns' | 'codexCloudRuns';
  name: string;
}[] = [
  { harness: 'claude', field: 'cloudRuns', name: 'Claude Code' },
  { harness: 'codex', field: 'codexCloudRuns', name: 'Codex' },
];

/**
 * Whether the project may send Claude Code runs to claude.ai and Codex runs
 * to Codex Cloud, each agent's on its own. A project asks the first time;
 * here the user can change that answer either way.
 */
export const cloudGroup: ProjectSettingsGroup = {
  id: 'cloud',
  title: 'Cloud runs',
  settings: [
    {
      label: 'Cloud runs',
      help: 'Whether the project may send runs to claude.ai or Codex Cloud.',
      keywords: ['claude.ai', 'codex cloud', 'remote', 'cloud'],
      anchor: 'project-settings-cloud',
    },
  ],
  mount(context) {
    function tick(
      project: Project,
      { harness, field, name }: (typeof TICKS)[number],
    ): HTMLElement {
      const box = el('input', { type: 'checkbox', checked: project[field] });
      box.dataset['focusKey'] = `cloud:${harness}`;
      box.addEventListener('change', () => {
        context
          .save(
            project.id,
            field === 'cloudRuns'
              ? { cloudRuns: box.checked }
              : { codexCloudRuns: box.checked },
          )
          .catch((error: unknown) => {
            context.onError(error);
            // Back to what is stored.
            context.redraw();
          });
      });
      return el(
        'label',
        { className: 'setting-check' },
        box,
        `Send ${name} runs to the cloud`,
      );
    }

    return {
      draw: (project) => [
        el('p', {
          className: 'settings-intro',
          textContent:
            'A cloud run keeps going with this computer off. Its prompt, the project’s GitHub repository and the run’s conversation go to Anthropic (Claude Code) or OpenAI (Codex) and are kept there; pages, tasks and mail stay here.',
        }),
        ...TICKS.map((each) => tick(project, each)),
      ],
    };
  },
};
