import type { Passage, PassageGroup } from '@ariadne/contracts';
import { ACTION_NOTICE_MS } from '../notice.ts';
import { commandKey, type Shell } from '../shell.ts';
import { didAction } from '../tips/actions.ts';
import { currentTitles } from './passage-view.ts';

export interface MentionLinks {
  /** Turns a mention of page `id` into a link, with Undo in the notice. */
  link(id: string, group: PassageGroup, passage: Passage): Promise<void>;
  /** Forgets the last Link: another page opened. */
  forget(): void;
}

/**
 * Link and its Undo. The notice offers Undo for a few seconds, and Ctrl+Z
 * in `section` does the same meanwhile; `changed` loads the lists again
 * after either, and `writing` drops answers already on their way.
 */
export function createMentionLinks(
  shell: Shell,
  {
    section,
    writing,
    changed,
  }: {
    section: HTMLElement;
    writing(): void;
    changed(): Promise<void>;
  },
): MentionLinks {
  const titleOf = currentTitles(shell);
  let linking = false;
  let last: { id: string; until: number } | undefined;

  /** Undoes the Link that gave `undoId`, once. */
  async function undo(undoId: string): Promise<void> {
    if (last?.id === undoId) last = undefined;
    writing();
    const { undone } = await shell.api.call('backlinks.undoLink', { undoId });
    shell.showNotice(
      undone
        ? 'Link undone.'
        : 'Nothing to undo: the link was changed since, or it was too long ago.',
    );
    await changed();
    // Undo's button went with the notice: land back in the list.
    if (document.activeElement === document.body && !section.hidden)
      section.querySelector<HTMLElement>('.backlinks-toggle')?.focus();
  }

  section.addEventListener('keydown', (event) => {
    if (
      commandKey(event) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'z' &&
      last &&
      Date.now() < last.until
    ) {
      event.preventDefault();
      shell.run(undo(last.id));
    }
  });

  return {
    async link(id, group, passage) {
      // The mentions' numbers change with each link: one at a time.
      if (linking) return;
      linking = true;
      writing();
      try {
        const { undoId } = await shell.api.call('backlinks.link', {
          id,
          sourceId: group.id,
          at: passage.at,
        });
        didAction('page-link-added');
        last = { id: undoId, until: Date.now() + ACTION_NOTICE_MS };
        const text = `Linked the mention in ${titleOf(group.id, group.title) || 'Untitled'}.`;
        shell.showNotice(text, {
          label: 'Undo',
          name: `Undo: ${text}`,
          run: () => shell.run(undo(undoId)),
        });
      } finally {
        linking = false;
        await changed();
      }
    },
    forget() {
      last = undefined;
    },
  };
}
