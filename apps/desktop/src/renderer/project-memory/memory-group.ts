import { isArchived, type Project } from '@ariadne/contracts';
import { el } from '../dom.ts';
import type { ProjectSettingsGroup } from '../project-settings/group.ts';
import { memoryTile } from './memory-text.ts';

/**
 * Settings › Projects › Memory: **Use my Memory in this project**, whether
 * the project's chats and runs also get the user's own Memory page, and
 * what the project's own Memory page holds.
 */
export const memoryGroup: ProjectSettingsGroup = {
  id: 'memory',
  title: 'Memory',
  settings: [
    {
      label: 'Use my Memory in this project',
      help: 'Whether chats and runs in the project also get your own Memory page, beside the project’s.',
      keywords: ['memory', 'personal', 'preferences', 'remember', 'facts'],
      anchor: 'project-settings-memory',
    },
  ],
  mount(context) {
    /** Projects asked about while the section shows. */
    const asked = new Set<string>();
    /** A switch whose answer is on its way, by project. */
    const saving = new Map<string, boolean>();
    let stop: (() => void) | undefined;

    function draw(project: Project): Node[] {
      if (!asked.has(project.id)) {
        asked.add(project.id);
        context.memory.load(project.id).catch(context.onError);
      }
      const state = context.memory.get(project.id);
      const checked = saving.get(project.id) ?? state?.usePersonal ?? true;
      const box = el('input', { type: 'checkbox', checked });
      box.dataset['focusKey'] = 'memory:personal';
      box.disabled = !state || isArchived(project);
      box.addEventListener('change', () => {
        const use = box.checked;
        saving.set(project.id, use);
        context.memory
          .usePersonal(project.id, use)
          .catch(context.onError)
          .finally(() => {
            saving.delete(project.id);
            // Back to what is stored, if it failed.
            context.redraw();
          });
      });
      return [
        el('p', {
          className: 'settings-intro',
          textContent:
            'Chats and agent runs in this project keep its Memory page in mind: what you and agents learned about it. Select text in a chat’s answer or a run’s reply and choose Remember in project to add to it.',
        }),
        el(
          'label',
          { className: 'setting-check' },
          box,
          'Use my Memory in this project',
        ),
        el('p', {
          className: 'hint',
          textContent: `Your own Memory page holds preferences for every chat. Turn this off when they don’t fit this project. The project’s memory: ${memoryTile(state).status}.`,
        }),
      ];
    }

    return {
      draw,
      show() {
        asked.clear();
        stop = context.memory.onChange(() => context.redraw());
      },
      hide() {
        stop?.();
        stop = undefined;
      },
    };
  },
};
