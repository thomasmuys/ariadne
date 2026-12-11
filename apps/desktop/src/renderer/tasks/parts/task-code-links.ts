import type { CodeLink, CodeLinkSource } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { runTime } from '../../runs/run-time.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';

export interface CodeLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'openWebLink'>;
  onError(error: unknown): void;
}

export interface TaskCodeLinks {
  readonly element: HTMLElement;
  /**
   * Loads and shows the commits and pull requests that mention a task.
   * Undefined clears the list and drops answers still on their way.
   */
  show(taskId: string | undefined): Promise<void>;
}

const STATE_LABELS = { open: 'Open', merged: 'Merged', closed: 'Closed' };

/** What a code link says: what it is, its title and where it stands. */
export function codeLinkText(link: CodeLink, now = new Date()): string {
  if (link.kind === 'pullRequest')
    return `#${link.number} ${link.title} (${STATE_LABELS[link.state]})`;
  const by = [link.author, runTime(link.at, now)].filter(Boolean).join(', ');
  return `${link.sha.slice(0, 7)} ${link.title} (${by})`;
}

/**
 * The commits and pull requests that mention the open task's key. Pull
 * requests come from GitHub and are slower, so each kind has its own list,
 * filled as its answer arrives: one never redraws the other under the
 * pointer.
 */
export function createTaskCodeLinks({
  api,
  onError,
}: CodeLinksOptions): TaskCodeLinks {
  const element = document.createElement('section');
  // Styled like the pages that mention the task, the list above it.
  element.className = 'task-mentions task-code-links';
  element.hidden = true;
  const heading = document.createElement('h2');
  heading.textContent = 'Code';
  const lists = {
    pullRequests: list('Pull requests'),
    commits: list('Commits'),
  } satisfies Record<CodeLinkSource, HTMLUListElement>;
  element.append(heading, lists.pullRequests, lists.commits);
  let taskId: string | undefined;
  /** Every change of task asks anew; each answer checks it. */
  const loads = latestAnswer();

  function list(label: string): HTMLUListElement {
    const ul = document.createElement('ul');
    ul.setAttribute('aria-label', label);
    return ul;
  }

  function item(link: CodeLink): HTMLLIElement {
    const li = document.createElement('li');
    const text = codeLinkText(link);
    if (!link.url) {
      // A commit in a repository that is not on GitHub has no page to open.
      li.textContent = text;
      return li;
    }
    const url = link.url;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = url;
    button.addEventListener('click', () => {
      api.openWebLink(url).catch(onError);
    });
    li.append(button);
    return li;
  }

  function fill(source: CodeLinkSource, links: readonly CodeLink[]): void {
    lists[source].replaceChildren(...links.map(item));
    lists[source].hidden = links.length === 0;
    element.hidden = lists.pullRequests.hidden && lists.commits.hidden;
  }

  async function load(source: CodeLinkSource, mine: Asked): Promise<void> {
    const id = taskId;
    if (!id) return;
    let links: CodeLink[];
    try {
      links = await api.call('tasks.codeLinks', { id, source });
    } catch {
      // The host went away: the list stays empty; reopening loads again.
      return;
    }
    if (!mine.stale() && taskId === id) fill(source, links);
  }

  return {
    element,
    async show(next) {
      taskId = next;
      const mine = loads.ask();
      fill('pullRequests', []);
      fill('commits', []);
      if (next)
        await Promise.all([load('commits', mine), load('pullRequests', mine)]);
    },
  };
}
