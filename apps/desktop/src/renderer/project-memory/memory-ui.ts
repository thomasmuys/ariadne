import { MAX_REWRITE_CHARS, type RewriteAsk } from '@ariadne/contracts';
import type { Editor } from '@ariadne/editor';
import { el } from '../dom.ts';
import { currentView } from '../current-view.ts';
import { $, type Shell } from '../shell.ts';
import { followMemory, type MemoryFollower } from './follow-memory.ts';
import { memoryNote } from './memory-text.ts';
import {
  createRememberButton,
  type Rememberable,
} from './remember-selection.ts';

export interface MemoryUi {
  readonly follower: MemoryFollower;
  /** Shows the note in the page's header when it is a project's Memory page. */
  render(): void;
  /** Opens a project's Memory page, making it first if it has none. */
  open(projectId: string): Promise<void>;
  /** **Tidy memory**: opens the page and asks AI for a shorter one. */
  tidy(projectId: string): Promise<void>;
}

export interface MemoryUiOptions {
  /** Opens page `id` in the window; settles once its editor is there. */
  openPage(id: string): Promise<void>;
  /** Asks AI for `ask` over the text selected in `editor` (Ask AI). */
  rewrite(editor: Editor, ask: RewriteAsk): void;
}

/**
 * A project's memory in the window: the note in the Memory page's header,
 * **Remember in project** under text selected in a chat's answer or a
 * run's reply, notes from agents counted as new until the page is seen,
 * **Tidy memory**, and **Open project memory**, **Tidy project memory**
 * and **Remember selection in project** in Ctrl+K.
 */
export function createMemoryUi(
  shell: Shell,
  { openPage, rewrite }: MemoryUiOptions,
): MemoryUi {
  const { api } = shell;
  const follower = followMemory(api, shell.showError);
  const note = el('span', { className: 'instructions-size memory-note' });
  note.id = 'page-memory-note';
  note.hidden = true;
  $('#page-project-note').after(note);
  /** Projects whose memory this note asked for. */
  const asked = new Set<string>();
  /** Projects whose notes are being marked seen, to ask once at a time. */
  const seeing = new Set<string>();
  const inUse = (projectId: string) =>
    shell.connected && shell.projects.some((p) => p.id === projectId);

  const openPageRow = () =>
    shell.current && shell.pagesById.get(shell.current.id);

  function render(): void {
    const page = openPageRow();
    const projectId = page?.projectId ?? null;
    const state = projectId === null ? undefined : follower.get(projectId);
    if (projectId !== null && !state && !asked.has(projectId)) {
      // Asked once per project; a reconnect asks again through the follower.
      asked.add(projectId);
      follower.load(projectId).catch(() => {
        // Deleted meanwhile: no note.
      });
    }
    if (!page || state?.pageId !== page.id) {
      note.hidden = true;
      return;
    }
    note.hidden = false;
    note.textContent = memoryNote(state);
    note.dataset['level'] = state.cut ? 'cut' : 'ok';
    // A page kept open behind another view, such as the run, isn't seen.
    if (state.newNotes > 0 && currentView() === 'page')
      markSeen(state.projectId);
  }
  follower.onChange(() => render());
  // Back on the page from another view: its notes are seen now.
  onViewChange(render);

  /** The page is open: its notes from agents are seen. */
  function markSeen(projectId: string): void {
    if (seeing.has(projectId) || !inUse(projectId)) return;
    seeing.add(projectId);
    follower
      .seen(projectId)
      .catch(() => {
        // Archived or gone meanwhile: the count stays until the next look.
      })
      .finally(() => seeing.delete(projectId));
  }

  async function open(projectId: string): Promise<void> {
    const page = await follower.open(projectId);
    await openPage(page.id);
  }

  async function tidy(projectId: string): Promise<void> {
    const page = await follower.open(projectId);
    await openPage(page.id);
    const session = shell.current;
    if (session?.id !== page.id) return;
    tidyPage(session.editor, rewrite, shell.showError);
  }

  async function remember({ projectId, text }: Rememberable): Promise<void> {
    const { pageId, undo } = await follower.remember(projectId, text);
    const name = shell.projects.find((p) => p.id === projectId)?.name;
    shell.showNotice(
      `Remembered in ${name ? `${name}’s` : 'the project’s'} memory.`,
      {
        label: 'Undo',
        name: 'Undo remembering',
        run: () =>
          shell.run(api.call('pages.update', { id: pageId, update: undo })),
      },
    );
  }

  const selection = createRememberButton({
    live: inUse,
    remember: (chosen) => shell.run(remember(chosen)),
    keepWhile: () => !$('#palette').hidden,
  });

  shell.commands.add({
    id: 'projects.memory',
    title: 'Open project memory',
    keywords: ['memory', 'remember', 'notes', 'learned', 'facts', 'agents'],
    enabled: () => chosenProject() !== undefined,
    run: () => {
      const projectId = chosenProject();
      if (projectId !== undefined) shell.run(open(projectId));
    },
  });

  shell.commands.add({
    id: 'projects.tidyMemory',
    title: 'Tidy project memory',
    keywords: ['memory', 'shorten', 'duplicates', 'clean up', 'ai'],
    enabled: () => {
      const projectId = chosenProject();
      const state =
        projectId === undefined ? undefined : follower.get(projectId);
      return shell.connected && (state?.lines ?? 0) > 0;
    },
    run: () => {
      const projectId = chosenProject();
      if (projectId !== undefined) shell.run(tidy(projectId));
    },
  });

  shell.commands.add({
    id: 'projects.rememberSelection',
    title: 'Remember selection in project',
    keywords: ['memory', 'save', 'note', 'remember in project'],
    enabled: () => selection.pending() !== undefined,
    run: () => {
      const chosen = selection.take();
      if (chosen) shell.run(remember(chosen));
    },
  });

  /** The chosen project, or else the open page's, while in use. */
  function chosenProject(): string | undefined {
    const id = shell.selectedProject ?? openPageRow()?.projectId ?? undefined;
    return id !== undefined && inUse(id) ? id : undefined;
  }

  return { follower, render, open, tidy };
}

/** Calls `listener` when the window shows another view, or the page again. */
function onViewChange(listener: () => void): void {
  const main = document.querySelector('main');
  if (main)
    new MutationObserver(listener).observe(main, {
      attributeFilter: ['data-view'],
    });
}

/** Asks AI to tidy the whole page, unless it is too long for one ask. */
function tidyPage(
  editor: Editor,
  rewrite: MemoryUiOptions['rewrite'],
  showError: (error: unknown) => void,
): void {
  const { doc } = editor.state;
  if (doc.textBetween(0, doc.content.size, '\n').length > MAX_REWRITE_CHARS) {
    showError(
      new Error(
        `This Memory page is too long to tidy at once (over ${MAX_REWRITE_CHARS.toLocaleString('en')} characters). Select a part of it and use Ask AI, or move older notes to a page of their own.`,
      ),
    );
    return;
  }
  // The whole page, as the suggestion replaces it.
  editor.commands.selectAll();
  rewrite(editor, { action: 'tidyMemory' });
}
