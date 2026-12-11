/**
 * The gallery's small marks and the tokens behind everything: colour roles,
 * type, icons, chips and badges, and the task status and priority marks.
 */
import {
  LABEL_COLORS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskStatus,
} from '@ariadne/contracts';
import { DEFAULT_THEME, themeColours } from '../../theme-palette.ts';
import { choicePill } from '../databases/property-display.ts';
import { el } from '../dom.ts';
import { icon, type IconName } from '../icons.ts';
import { ICON_PATHS } from '../icon-paths.ts';
import { labelled } from '../picker/choices.ts';
import { createPicker } from '../picker/picker.ts';
import { progressMark, statusPicker } from '../task-controls.ts';
import { COLOR_LABELS, labelChip, PRIORITY_LABELS } from '../task-fields.ts';
import { STATUS_LABELS } from '../task-moves.ts';
import { showSaveState, type SaveState } from '../view-head.ts';
import { type GallerySection, specimen, specimenRow } from './specimen.ts';

/** Which rows of swatches a colour role sits in, by its name. */
const ROLE_GROUPS: readonly [string, RegExp][] = [
  ['Marks', /^(status|priority|epic|kind)-|^epic/],
  ['Content', /^(code|callout|label|highlight|text-highlight|find-match)/],
];

/**
 * A swatch per colour role, read live from the window's sheet, so it shows
 * the theme in force (and, from Settings › Appearance, its accent and
 * contrast). The role names come from the generator, never a copied list.
 */
function colourRows(): HTMLElement[] {
  const roles = Object.keys(themeColours(DEFAULT_THEME, 'light'));
  const groups = new Map<string, string[]>([['Interface', []]]);
  for (const role of roles) {
    const group =
      ROLE_GROUPS.find(([, pattern]) => pattern.test(role))?.[0] ?? 'Interface';
    groups.set(group, [...(groups.get(group) ?? []), role]);
  }
  return [...groups].map(([group, names]) =>
    specimenRow(group, ...names.map(swatch)),
  );
}

function swatch(role: string): HTMLElement {
  const chip = el('span', { className: 'gallery-swatch' });
  chip.style.setProperty('--swatch', `var(--${role})`);
  return specimen(`--${role}`, chip);
}

const TYPE_SIZES = [
  ['--text-xs', 'Badges and key hints'],
  ['--text-sm', 'Section labels and metadata'],
  ['--text-base', 'Interface text, buttons and fields'],
  ['--text-md', 'Panel and dialog titles'],
  ['--text-lg', 'Headings inside a view'],
  ['--text-xl', 'View titles'],
] as const;

function typeRows(): HTMLElement[] {
  const sizes = TYPE_SIZES.map(([token, use]) => {
    const line = el('span', { className: 'gallery-type', textContent: use });
    line.style.setProperty('--size', `var(${token})`);
    return specimen(token, line);
  });
  const writing = el('p', {
    className: 'gallery-writing',
    textContent:
      'Page text is set in the writing font, at the writing size, for reading.',
  });
  const secondary = el('span', {
    className: 'gallery-text-2',
    textContent: 'Metadata, hints and labels',
  });
  return [
    specimenRow('Interface', ...sizes),
    specimenRow(
      'Writing and secondary',
      specimen('--font-writing', writing),
      specimen('--text-2', secondary),
      specimen('Key hint', el('kbd', { textContent: 'Ctrl K' })),
    ),
  ];
}

function iconRows(): HTMLElement[] {
  const names = Object.keys(ICON_PATHS) as IconName[];
  return [
    specimenRow(
      'Lucide line icons',
      ...names.map((name) =>
        specimen(name, el('span', { className: 'gallery-icon' }, icon(name))),
      ),
    ),
  ];
}

/** A filter chip, as the task filters draw it beside Filter. */
function filterChip(text: string): HTMLButtonElement {
  const chip = el('button', {
    type: 'button',
    className: 'filter-chip',
    title: 'Remove filter',
  });
  chip.append(el('span', { textContent: text }), icon('close'));
  return chip;
}

function saveStatus(state: SaveState): HTMLElement {
  const status = el('span', { className: 'save-status' });
  showSaveState(status, state);
  return specimen(state, status);
}

function chipRows(): HTMLElement[] {
  return [
    specimenRow(
      'Labels',
      ...LABEL_COLORS.map((color) =>
        specimen(
          color,
          labelChip({ id: color, name: COLOR_LABELS[color], color }),
        ),
      ),
    ),
    specimenRow(
      'Property pills',
      ...['gray', 'red', 'blue', 'purple'].map((color) =>
        specimen(color, choicePill(`Option ${color}`, color)),
      ),
      ...TASK_STATUSES.map((status) =>
        specimen(
          `Status ${status}`,
          choicePill(STATUS_LABELS[status], 'gray', status),
        ),
      ),
    ),
    specimenRow(
      'Chips and badges',
      specimen('Filter chip', filterChip('Priority: High')),
      specimen(
        'Key',
        el('span', { className: 'task-key', textContent: 'T-12' }),
      ),
      specimen(
        'Kind',
        el('span', { className: 'task-kind', textContent: 'Epic' }),
      ),
      specimen('Progress', progressMark(3, 5, 'task')),
      specimen('Progress, done', progressMark(4, 4, 'epic')),
    ),
    specimenRow(
      'Save status',
      ...(['saved', 'saving', 'failed'] as const).map(saveStatus),
    ),
  ];
}

const STATUS_ICONS: Record<TaskStatus, IconName> = {
  todo: 'statusTodo',
  doing: 'statusDoing',
  done: 'statusDone',
};

/** A task row's status menu, in a row so the row's quiet style applies. */
function rowStatus(status: TaskStatus): HTMLElement {
  const picker = statusPicker('task-status-select');
  picker.value = status;
  picker.setAttribute('aria-label', `Status: ${STATUS_LABELS[status]}`);
  return specimen(STATUS_LABELS[status], inTaskRow(picker));
}

function rowPriority(priority: (typeof TASK_PRIORITIES)[number]): HTMLElement {
  const picker = createPicker({
    className: 'task-priority',
    choices: labelled(TASK_PRIORITIES, PRIORITY_LABELS),
    value: priority,
    label: `Priority: ${PRIORITY_LABELS[priority]}`,
  });
  picker.dataset.priority = priority;
  return specimen(PRIORITY_LABELS[priority], inTaskRow(picker));
}

/** Wraps a task field in the row element whose rules draw it. */
function inTaskRow(field: HTMLElement): HTMLElement {
  return el('div', { className: 'task gallery-task-row' }, field);
}

function statusRows(): HTMLElement[] {
  const marks = (Object.entries(STATUS_ICONS) as [TaskStatus, IconName][]).map(
    ([status, name]) =>
      specimen(
        name,
        el(
          'span',
          { className: 'gallery-mark' },
          icon(name),
          STATUS_LABELS[status],
        ),
      ),
  );
  const priorityIcons = (
    [
      'priorityNone',
      'priorityLow',
      'priorityMedium',
      'priorityHigh',
      'priorityUrgent',
    ] as const
  ).map((name) =>
    specimen(name, el('span', { className: 'gallery-mark' }, icon(name))),
  );
  return [
    specimenRow(
      'Status icons',
      ...marks,
      specimen(
        'statusCancelled',
        el(
          'span',
          { className: 'gallery-mark' },
          icon('statusCancelled'),
          'Cancelled',
        ),
      ),
    ),
    specimenRow('Priority icons', ...priorityIcons),
    specimenRow('Status in a task row', ...TASK_STATUSES.map(rowStatus)),
    specimenRow('Priority in a task row', ...TASK_PRIORITIES.map(rowPriority)),
  ];
}

/** The tokens every component is built from, which the gallery opens with. */
export const TOKEN_SECTIONS: readonly GallerySection[] = [
  { id: 'gallery-colours', title: 'Colour roles', draw: colourRows },
  { id: 'gallery-type', title: 'Type', draw: typeRows },
  { id: 'gallery-icons', title: 'Icons', draw: iconRows },
];

export const MARK_SECTIONS: readonly GallerySection[] = [
  { id: 'gallery-chips', title: 'Chips and badges', draw: chipRows },
  { id: 'gallery-status', title: 'Status and priority', draw: statusRows },
];
