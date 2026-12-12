import { el } from '../../dom.ts';
import { createMenuButton } from '../../menu-button.ts';
import { moveChoices, type MoveChoice } from '../state/chat-projects.ts';
import type { Project } from '@ariadne/contracts';
import { projectLabel } from '../../archived-projects.ts';

export interface MoveToProject {
  /** The button, then the menu it opens. */
  readonly elements: HTMLElement[];
  /** Points it at a conversation and its project; hides it for none. */
  show(
    conversation: { id: string; projectId: string | null } | undefined,
  ): void;
  /** Opens the menu, for Ctrl+K; false when it is hidden. */
  open(): boolean;
  /** Whether `open` would open it. */
  canOpen(): boolean;
}

/**
 * Move to project in a conversation's header: a button that names the
 * project the conversation is in, and opens a menu of every project in use,
 * with that one checked, and No project.
 */
export function createMoveToProject({
  projects,
  move,
}: {
  /** Every project, archived ones too. */
  projects(): readonly Project[];
  /**
   * Moves conversation `id` to `projectId`, or out of every project with
   * null, from project `from` (for Undo).
   */
  move(id: string, projectId: string | null, from: string | null): void;
}): MoveToProject {
  const opener = el('button', {
    type: 'button',
    className: 'quiet small chat-move',
    title: 'Move this conversation to another project',
  });
  const menu = el('div', { className: 'menu chat-move-menu', hidden: true });
  let shown: { id: string; projectId: string | null } | undefined;
  /** The project the shown conversation is in; one deleted since counts as none. */
  const own = () =>
    projects().find((project) => project.id === shown?.projectId);
  const canOpen = () => !opener.hidden && opener.isConnected;
  createMenuButton<MoveChoice>({
    button: opener,
    menu,
    choices: () => moveChoices(projects(), shown?.projectId ?? null),
    choose: (choice) => {
      // The menu leaves the keys to whoever chose: back to the button.
      opener.focus();
      if (shown && choice.projectId !== (own()?.id ?? null))
        move(shown.id, choice.projectId, own()?.id ?? null);
    },
    label: 'Move to project',
    floating: true,
  });
  return {
    elements: [opener, menu],
    show(conversation) {
      shown = conversation;
      const project = own();
      const name = project ? projectLabel(project) : 'No project';
      opener.textContent = name;
      opener.setAttribute('aria-label', `Project: ${name}. Move to project`);
      // With no project to move to, there is nothing to offer.
      opener.hidden =
        !conversation || (project === undefined && projects().length === 0);
    },
    canOpen,
    open() {
      if (!canOpen()) return false;
      opener.focus();
      opener.click();
      return true;
    },
  };
}
