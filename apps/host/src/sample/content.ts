import type {
  LabelColor,
  TaskKind,
  TaskPriority,
  TaskStatus,
} from '@ariadne/contracts';

/*
 * What the sample content is: a made-up game project small enough to take
 * in at a glance, with something on every view a new workspace shows empty.
 * Pure data; `SampleService` turns it into pages, tasks and a sprint.
 */

export type SampleTaskKey =
  'epic' | 'fuel' | 'moths' | 'dawn' | 'pitch' | 'title' | 'playtest' | 'music';

export type SamplePageKey = 'start' | 'design' | 'levels' | 'playtest';

/** How the content links to the items made for it, as Markdown. */
export interface SampleLinks {
  page(key: SamplePageKey): string;
  task(key: SampleTaskKey): string;
  /** A board of the sample project's tasks, alone on its line. */
  board: string;
  /** A link to the sample daily note; undefined when that day had one already. */
  daily: string | undefined;
}

export interface SampleTask {
  key: SampleTaskKey;
  title: string;
  status: TaskStatus;
  priority?: TaskPriority;
  kind?: TaskKind;
  parent?: SampleTaskKey;
  /** Days after today it is due. */
  dueIn?: number;
  inSprint?: boolean;
  blockedBy?: SampleTaskKey;
  description?: (links: SampleLinks) => string;
}

export interface SamplePage {
  key: SamplePageKey;
  title: string;
  icon: string;
  parent?: SamplePageKey;
  markdown: (links: SampleLinks) => string;
}

export const SAMPLE_PROJECT: { name: string; icon: string; color: LabelColor } =
  { name: 'Lantern Keeper (sample)', icon: '🏮', color: 'orange' };

/** The sprint, which starts today. */
export const SAMPLE_SPRINT = { name: 'Sample sprint', days: 14 };

/** Parents come before the tasks inside them. */
export const SAMPLE_TASKS: readonly SampleTask[] = [
  {
    key: 'epic',
    title: 'Prototype the core loop',
    status: 'doing',
    priority: 'high',
    kind: 'epic',
  },
  {
    key: 'fuel',
    title: 'Lamp fuel runs down over the night',
    status: 'done',
    parent: 'epic',
    inSprint: true,
  },
  {
    key: 'moths',
    title: 'Moths fly to the dimmest lantern',
    status: 'doing',
    priority: 'high',
    parent: 'epic',
    dueIn: 2,
    inSprint: true,
    description: (links) =>
      [
        'Each moth picks the dimmest lantern in reach and flies to it. Shooing one away costs the keeper a second.',
        '',
        `The second night in ${links.page('levels')} is built around this.`,
      ].join('\n'),
  },
  {
    key: 'dawn',
    title: 'Count the lanterns still lit at dawn',
    status: 'todo',
    priority: 'medium',
    parent: 'epic',
    dueIn: 5,
    inSprint: true,
    blockedBy: 'moths',
  },
  {
    key: 'pitch',
    title: 'Write the one-line pitch',
    status: 'done',
  },
  {
    key: 'playtest',
    title: 'Run a playtest with three friends',
    status: 'todo',
    priority: 'medium',
    dueIn: 9,
    inSprint: true,
    description: (links) =>
      `Three friends, twenty minutes each. Write down what happens in ${links.page('playtest')}.`,
  },
  {
    key: 'title',
    title: 'Sketch the title screen',
    status: 'todo',
    priority: 'low',
  },
  {
    key: 'music',
    title: 'Find a calm night-time music loop',
    status: 'todo',
  },
];

/** Parents come before the pages inside them. */
export const SAMPLE_PAGES: readonly SamplePage[] = [
  {
    key: 'start',
    title: 'Start here',
    icon: '👋',
    markdown: (links) =>
      [
        'This is **sample content**: a small made-up game project to show what Ariadne can do. Change anything you like. When you are done, remove all of it from **Get started** on Home or from **Settings › Sample content**.',
        '## Look around',
        `- ${links.page('design')} is a design document, with ${links.page('levels')} inside it. Pages link to each other, and each page lists the pages that link back to it.`,
        `- **Tasks** in the sidebar holds the project's tasks. Switch it to the board to see them by status, or open ${links.task('epic')} to see the tasks inside an epic.`,
        '- Four tasks are in **Sample sprint**, which runs for two weeks from today.',
        ...(links.daily
          ? [
              `- Yesterday's daily note, ${links.daily}, shows notes and tasks side by side.`,
            ]
          : []),
        `- ${links.page('playtest')} is waiting for a playtest that has not happened yet.`,
        '## The board',
        links.board,
      ].join('\n'),
  },
  {
    key: 'design',
    title: 'Game design doc',
    icon: '📜',
    markdown: (links) =>
      [
        '## Pitch',
        `A lighthouse keeper keeps the harbour's lanterns lit through one long night, while moths and wind try to put them out. (${links.task('pitch')})`,
        '## Core loop',
        '1. Walk the harbour and refill lanterns before they go dark.',
        '2. Shoo moths away from the dimmest light.',
        '3. At dawn, every lantern still lit earns a star.',
        '',
        `The work on it is in ${links.task('epic')}.`,
        '## Levels',
        `The first nights are planned in ${links.page('levels')}.`,
        '## Open questions',
        '- Should the wind blow from one side each night?',
        `- How long should a night last? ${links.task('playtest')} will tell.`,
      ].join('\n'),
  },
  {
    key: 'levels',
    title: 'Level ideas',
    icon: '🗺️',
    parent: 'design',
    markdown: (links) =>
      [
        `The first nights, easiest first. Each one follows the loop in ${links.page('design')}.`,
        '1. **Calm harbour**: four lanterns and no wind.',
        `2. **Moth season**: twice the moths, and they go for the dimmest lantern (${links.task('moths')}).`,
        '3. **Storm night**: the wind blows out a lantern every minute.',
        '4. **Fog**: the far lanterns only show when the keeper is close.',
      ].join('\n'),
  },
  {
    key: 'playtest',
    title: 'Playtest notes',
    icon: '🧪',
    markdown: (links) =>
      [
        `For ${links.task('playtest')}.`,
        '## What to watch',
        '- Do players notice that fuel runs down?',
        '- When do they lose their first lantern?',
        '- Do they ever stop to look at the sea?',
        '## Notes',
        '- ',
      ].join('\n'),
  },
];

/** Yesterday's daily note. */
export const sampleDailyNote = (links: SampleLinks): string =>
  [
    `*A sample daily note, from ${links.page('start')}. Remove sample content deletes it with the rest.*`,
    '## Plan',
    `- ${links.task('moths')}`,
    `- ${links.task('dawn')}`,
    '## Notes',
    `- Fuel now runs down over the night (${links.task('fuel')}). It feels tense in a good way.`,
    `- Idea for a level: fog that hides the far lanterns. Added it to ${links.page('levels')}.`,
  ].join('\n');
