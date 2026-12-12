import type { Project, ProjectWorkspace } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el, keepingFocus } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { InstructionsFollower } from '../project-instructions/follow-instructions.ts';
import { stripContent, type StripActions } from './parts/draw.ts';

export interface WorkspaceStripOptions extends Omit<StripActions, 'retry'> {
  api: Pick<AriadneBridge, 'call'>;
  /** Each project's instructions, as the host tells them. */
  instructions: Pick<InstructionsFollower, 'get' | 'load' | 'onChange'>;
  onError(error: unknown): void;
}

export interface WorkspaceStrip {
  readonly element: HTMLElement;
  /** Shows `project`'s workspace, looking at its folders afresh. */
  show(project: Project): void;
  /** Follows a change to the project; looks again if its folders changed. */
  update(project: Project): void;
  /** Drops answers on their way and stops following the window's focus. */
  hide(): void;
  /** After a reconnect: looks at the folders again, if it shows. */
  refresh(): Promise<void>;
}

/**
 * The Workspace strip under a project's title: a tile for each part of
 * what agents work with (instructions, memory, shared files, repositories),
 * and while something stops them, **Ready to work** with each fix. It
 * keeps its own element, outside the home's redraws, and draws again only
 * when what it shows changed.
 */
export function createWorkspaceStrip({
  api,
  instructions,
  onError,
  ...actions
}: WorkspaceStripOptions): WorkspaceStrip {
  let project: Project | undefined;
  let found: ProjectWorkspace | undefined;
  let failed: string | undefined;
  /** The folders last looked at, to look again only when they change. */
  let lookedAt = '';
  let shown = false;
  /** A look on its way, which a window focus meanwhile doesn't repeat. */
  let looking = false;
  const loads = latestAnswer(() => shown);
  const drawn = drawnState();
  /** Stops following instructions while hidden. */
  let unfollow: (() => void) | undefined;

  const heading = el('h2', { textContent: 'Workspace', tabIndex: -1 });
  heading.id = 'workspace-title';
  const content = el('div');
  const element = el('section', { className: 'home-section workspace' });
  element.setAttribute('aria-labelledby', heading.id);
  element.append(heading, content);
  const held = holdRedraws(content, () => draw());

  const foldersKey = (p: Project) =>
    JSON.stringify([p.id, p.folders.map((folder) => folder.path)]);

  async function load(): Promise<void> {
    const p = project;
    if (!p) return;
    lookedAt = foldersKey(p);
    const asked = loads.ask();
    looking = true;
    try {
      const answer = await api.call('projects.workspace', { projectId: p.id });
      if (asked.stale()) return;
      found = answer;
      failed = undefined;
    } catch (error) {
      if (asked.stale()) return;
      failed = errorText(error);
    } finally {
      if (!asked.stale()) looking = false;
    }
    draw();
  }

  /**
   * Looks again when the window comes back: a branch may have changed. Each
   * look starts Git per folder, so focus moving back and forth while one is
   * on its way starts no more.
   */
  const onFocus = () => {
    if (!looking) load().catch(onError);
  };

  /** Shows `next`, forgetting what was found for another project. */
  function take(next: Project): void {
    if (project?.id !== next.id) {
      found = undefined;
      failed = undefined;
    }
    project = next;
  }

  const stripActions = {
    ...actions,
    retry: () => load().catch(onError),
  };

  function draw(): void {
    const p = project;
    if (!shown || !p || held()) return;
    const told = instructions.get(p.id);
    if (!drawn.changed([p, found, failed, told])) return;
    const hadFocus = content.contains(document.activeElement);
    keepingFocus(content, () => {
      content.replaceChildren(
        ...stripContent(
          { project: p, found, failed, instructions: told },
          stripActions,
        ),
      );
    });
    // A fix that did its job is gone: keep the keyboard in the strip.
    if (hadFocus && !content.contains(document.activeElement)) heading.focus();
  }

  return {
    element,
    show(next) {
      if (!shown) {
        window.addEventListener('focus', onFocus);
        unfollow = instructions.onChange((state) => {
          if (state.projectId === project?.id) draw();
        });
      }
      shown = true;
      take(next);
      draw();
      load().catch(onError);
      instructions.load(next.id).catch(onError);
    },
    update(next) {
      if (!shown) return;
      if (project?.id !== next.id) instructions.load(next.id).catch(onError);
      take(next);
      if (foldersKey(next) !== lookedAt) load().catch(onError);
      draw();
    },
    hide() {
      shown = false;
      looking = false;
      window.removeEventListener('focus', onFocus);
      unfollow?.();
      unfollow = undefined;
      loads.drop();
    },
    async refresh() {
      if (shown) await load();
    },
  };
}
