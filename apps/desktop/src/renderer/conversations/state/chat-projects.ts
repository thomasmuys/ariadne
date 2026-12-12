import type { Conversation, Project } from '@ariadne/contracts';
import { projectLabel, splitArchived } from '../../archived-projects.ts';

/** The projects the assistant knows of: the chosen one, and every one. */
export interface ChatProjects {
  /** The chosen project; undefined for All projects. */
  chosen(): Project | undefined;
  /** Every project, archived ones too. */
  all(): readonly Project[];
}

/** Project `id` among `projects`; undefined for none, or one deleted since. */
export function projectById(
  projects: ChatProjects | undefined,
  id: string | null | undefined,
): Project | undefined {
  if (!id || !projects) return undefined;
  return projects.all().find((project) => project.id === id);
}

/** A row of the conversation list: a group's label, its empty note, or a conversation. */
export type ChatListRow =
  | { kind: 'label'; key: string; text: string }
  | { kind: 'empty'; key: string; text: string }
  | {
      kind: 'conversation';
      key: string;
      conversation: Conversation;
      /** The project to name on the row; none inside its own project's group. */
      project: Project | undefined;
      /** Its place among the conversations listed, from 0. */
      position: number;
    };

/**
 * The list's rows, most recently active first: with a project chosen, its
 * conversations under its name first, then the rest under Other
 * conversations, each naming its project. With none chosen, every
 * conversation naming its project. Nothing at all when there are none, so
 * the list's own empty note shows.
 */
export function chatListRows(
  list: readonly Conversation[],
  projects: ChatProjects | undefined,
): ChatListRow[] {
  if (list.length === 0) return [];
  const chosen = projects?.chosen();
  const row = (conversation: Conversation, position: number): ChatListRow => {
    const project = projectById(projects, conversation.projectId);
    return {
      kind: 'conversation',
      key: conversation.id,
      conversation,
      project: project?.id === chosen?.id ? undefined : project,
      position,
    };
  };
  if (!chosen) return list.map(row);
  const inside = list.filter((c) => c.projectId === chosen.id);
  const others = list.filter((c) => c.projectId !== chosen.id);
  return [
    { kind: 'label', key: 'label:project', text: projectLabel(chosen) },
    ...(inside.length > 0
      ? inside.map(row)
      : [
          {
            kind: 'empty' as const,
            key: 'empty:project',
            text: 'No conversations in this project yet. New ones you start here belong to it.',
          },
        ]),
    ...(others.length > 0
      ? [
          {
            kind: 'label' as const,
            key: 'label:others',
            text: 'Other conversations',
          },
          ...others.map((c, at) => row(c, inside.length + at)),
        ]
      : []),
  ];
}

/** One entry of Move to project's menu. */
export interface MoveChoice {
  label: string;
  /** The project it moves to; null for none. */
  projectId: string | null;
  checked: boolean;
  separator?: boolean;
}

/**
 * Move to project's choices for a conversation in `current`: every project
 * in use in rail order, the conversation's own archived project too, then
 * No project.
 */
export function moveChoices(
  all: readonly Project[],
  current: string | null,
): MoveChoice[] {
  // A project deleted since the list was fetched counts as none.
  if (!all.some((project) => project.id === current)) current = null;
  const { active, archived } = splitArchived(all);
  const own = archived.filter((project) => project.id === current);
  return [
    ...[...active, ...own].map((project) => ({
      label: projectLabel(project),
      projectId: project.id,
      checked: project.id === current,
    })),
    {
      label: 'No project',
      projectId: null,
      checked: current === null,
      ...(active.length + own.length > 0 ? { separator: true } : {}),
    },
  ];
}

/** What Move to project says it did, as the notice reads. */
export function movedText(title: string, project: Project | undefined): string {
  return project
    ? `Moved “${title}” to ${projectLabel(project)}.`
    : `Moved “${title}” out of its project.`;
}
