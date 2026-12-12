import {
  LABEL_COLORS,
  MAX_PROJECT_DESCRIPTION,
  type LabelColor,
  type Project,
} from '@ariadne/contracts';
import { button } from '../../dom.ts';
import { nameInput } from '../../name-input.ts';
import { createIconPicker } from '../../page-icons/icon-picker.ts';
import { createPicker } from '../../picker/picker.ts';
import { colorFromName, paintTile } from '../../rail/tile-look.ts';
import type { ProjectSettingsGroup } from '../group.ts';
import { settingRow } from '../setting-row.ts';

/** The words for each tile colour in the colour picker. */
const COLOR_NAMES: Readonly<Record<LabelColor, string>> = {
  gray: 'Grey',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
};

/**
 * A project's name and its tile in the rail: the icon (or first letter)
 * and the colour behind it.
 */
export const lookGroup: ProjectSettingsGroup = {
  id: 'look',
  title: 'Name and tile',
  settings: [
    {
      label: 'Project name',
      help: 'What the project is called in the rail, menus and search.',
      keywords: ['rename', 'title'],
      anchor: 'project-settings-name',
    },
    {
      label: 'Project description',
      help: 'What the project is about, also shown to agents when they list projects.',
      keywords: ['summary', 'about'],
      anchor: 'project-settings-description',
    },
    {
      label: 'Project icon',
      help: 'The emoji on the project’s tile in the rail.',
      keywords: ['emoji', 'tile', 'symbol'],
      anchor: 'project-settings-icon',
    },
    {
      label: 'Tile colour',
      help: 'The colour behind the project’s icon in the rail.',
      keywords: ['color', 'colour', 'tile'],
      anchor: 'project-settings-color',
    },
  ],
  mount(context) {
    /** The project the icon picker was opened for; a choice goes to it. */
    let pickingFor: Project | undefined;
    const save = (
      project: Project,
      changes: Parameters<typeof context.save>[1],
    ) => void context.save(project.id, changes).catch(context.onError);
    const icons = createIconPicker({
      parent: context.layer,
      label: 'Project icon',
      pick: (icon) => {
        if (pickingFor && pickingFor.icon !== icon) save(pickingFor, { icon });
      },
    });

    function name(project: Project): HTMLElement {
      const input = nameInput(
        project.name,
        'Project name',
        (value) => {
          const trimmed = value.trim();
          // A project needs a name: an emptied field gets it back.
          if (!trimmed) input.value = project.name;
          else save(project, { name: trimmed });
        },
        100,
      );
      input.id = 'project-settings-name';
      input.className = 'field project-settings-name';
      input.dataset['focusKey'] = 'name';
      return settingRow(input, 'Name');
    }

    function description(project: Project): HTMLElement {
      const input = nameInput(
        project.description ?? '',
        'Project description',
        (value) => save(project, { description: value.trim() }),
        MAX_PROJECT_DESCRIPTION,
      );
      input.id = 'project-settings-description';
      input.className = 'field project-settings-name';
      input.dataset['focusKey'] = 'description';
      return settingRow(
        input,
        'Description',
        'Shown to agents when they list projects.',
      );
    }

    function tile(project: Project): HTMLElement {
      const opener = button('', (event) => {
        if (icons.isOpen) return icons.close(true);
        pickingFor = project;
        icons.open(event.currentTarget as HTMLElement, project.icon);
      });
      paintTile(opener, project);
      opener.classList.add('project-tile');
      opener.id = 'project-settings-icon';
      opener.dataset['focusKey'] = 'icon';
      opener.title = project.icon ? 'Change icon' : 'Choose an icon';
      opener.setAttribute('aria-haspopup', 'dialog');
      opener.setAttribute('aria-expanded', 'false');
      return settingRow(
        opener,
        'Icon',
        'An emoji on its tile in the rail, or its first letter without one.',
      );
    }

    function color(project: Project): HTMLElement {
      const picker = createPicker({
        className: 'field project-color',
        choices: [
          {
            value: '',
            text: `From its name (${COLOR_NAMES[colorFromName(project.name)]})`,
          },
          ...LABEL_COLORS.map((value) => ({ value, text: COLOR_NAMES[value] })),
        ],
        value: project.color ?? '',
      });
      picker.id = 'project-settings-color';
      picker.dataset['focusKey'] = 'color';
      picker.addEventListener('change', () => {
        const value = LABEL_COLORS.find((c) => c === picker.value) ?? null;
        if (value !== project.color) save(project, { color: value });
      });
      return settingRow(
        picker,
        'Tile colour',
        'Behind its icon or first letter in the project rail.',
      );
    }

    return {
      draw: (project) => [
        name(project),
        description(project),
        tile(project),
        color(project),
      ],
      hide: () => icons.close(false),
    };
  },
};
