import type { CodeLink, CodeLinkSource } from '@ariadne/contracts';
import { basename } from 'node:path';
import {
  commitsMatching,
  type LoggedCommit,
  originUrl,
  pullRequestsTitled,
  repositoryOf,
} from './git.ts';
import type { ProjectStore } from './projects.ts';
import type { TaskStore } from './tasks.ts';

/** Most commits or pull requests asked of each repository. */
const PER_REPOSITORY = 20;
/** Most links of each kind shown on a task. */
const MAX_LINKS = 30;
/** Longest remote address read; anything longer is not a GitHub one. */
const MAX_REMOTE_CHARS = 500;

/**
 * A Git extended regular expression that finds `key` (`T-42`) as a whole
 * handle: not inside `ST-42` or `T-420`.
 */
export function keyPattern(key: string): string {
  // Both Git and JavaScript read this the same way. The key is `T-` and
  // digits (checked in `forTask`), so it needs no escaping.
  return `(^|[^A-Za-z0-9_-])${key}($|[^0-9])`;
}

/** Whether `text` mentions `key` as a whole handle, as `keyPattern` finds it. */
export function mentionsKey(text: string, key: string): boolean {
  return new RegExp(keyPattern(key)).test(text);
}

/**
 * The web address of a GitHub repository from its `origin` remote (SSH or
 * HTTPS), or undefined for any other host.
 */
export function githubUrlOf(remote: string): string | undefined {
  if (remote.length > MAX_REMOTE_CHARS) return undefined;
  const match =
    /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/|https:\/\/(?:[^@/\s]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      remote.trim(),
    );
  return match ? `https://github.com/${match[1]}/${match[2]}` : undefined;
}

export interface CodeLinksOptions {
  tasks: Pick<TaskStore, 'get'>;
  projects: Pick<ProjectStore, 'get' | 'list'>;
}

/**
 * Commits and pull requests that mention a task's key, read from the Git
 * repositories of the linked folders of its project. Nothing is stored: the
 * history is read again each time, so it is never out of date.
 */
export class CodeLinks {
  #tasks: CodeLinksOptions['tasks'];
  #projects: CodeLinksOptions['projects'];
  /** Reads still running, so opening a task again does not repeat them. */
  #reading = new Map<string, Promise<CodeLink[]>>();

  constructor({ tasks, projects }: CodeLinksOptions) {
    this.#tasks = tasks;
    this.#projects = projects;
  }

  /** The task's code links from `source`, newest first. */
  forTask(id: string, source: CodeLinkSource): Promise<CodeLink[]> {
    const task = this.#tasks.get(id);
    if (!/^T-\d+$/.test(task.key)) return Promise.resolve([]);
    const folders = this.#foldersOf(task.projectId);
    const reading = `${source}:${task.key}:${folders.join('\n')}`;
    let links = this.#reading.get(reading);
    if (!links) {
      links = this.#read(task.key, folders, source).finally(() =>
        this.#reading.delete(reading),
      );
      this.#reading.set(reading, links);
    }
    return links;
  }

  /** The linked folders to look in: the project's, or every project's. */
  #foldersOf(projectId: string | null): string[] {
    const projects = projectId
      ? [this.#projects.get(projectId)]
      : this.#projects.list();
    const paths = projects.flatMap((project) =>
      project.folders.filter((f) => !f.missing).map((f) => f.path),
    );
    return [...new Set(paths)];
  }

  async #read(
    key: string,
    folders: readonly string[],
    source: CodeLinkSource,
  ): Promise<CodeLink[]> {
    const roots = await repositoriesOf(folders);
    if (source === 'commits') return commitLinks(roots, key);
    return pullRequestLinks(roots, key);
  }
}

/** The repositories the folders are in, each once. */
async function repositoriesOf(folders: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    folders.map((folder) =>
      // Without Git there is no history to read; the task shows no links.
      repositoryOf(folder).catch(() => undefined),
    ),
  );
  return [...new Set(found.flatMap((repo) => (repo ? [repo.root] : [])))];
}

async function commitLinks(
  roots: readonly string[],
  key: string,
): Promise<CodeLink[]> {
  const perRoot = await Promise.all(
    roots.map(async (root) => {
      const [commits, remote] = await Promise.all([
        // A repository Git cannot read (broken, locked) just shows nothing.
        commitsMatching(root, keyPattern(key), PER_REPOSITORY).catch(
          (): LoggedCommit[] => [],
        ),
        originUrl(root),
      ]);
      const web = remote ? githubUrlOf(remote) : undefined;
      return commits.map((commit) => ({ commit, web, root }));
    }),
  );
  const seen = new Set<string>();
  const links: CodeLink[] = [];
  // ISO 8601 times in UTC sort as text.
  const newestFirst = perRoot
    .flat()
    .sort((a, b) => b.commit.at.localeCompare(a.commit.at));
  for (const { commit, web, root } of newestFirst) {
    // Two linked folders in one repository, or a commit on several clones.
    if (seen.has(commit.sha)) continue;
    seen.add(commit.sha);
    links.push({
      kind: 'commit',
      sha: commit.sha,
      title: commit.subject,
      author: commit.author,
      at: commit.at,
      url: web ? `${web}/commit/${commit.sha}` : null,
      repository: basename(root),
    });
  }
  return links.slice(0, MAX_LINKS);
}

async function pullRequestLinks(
  roots: readonly string[],
  key: string,
): Promise<CodeLink[]> {
  const perRoot = await Promise.all(
    roots.map((root) =>
      // Without `gh`, signed out, offline or not on GitHub: no pull requests,
      // which is the normal case for a folder that is not on GitHub.
      pullRequestsTitled(root, key, PER_REPOSITORY).catch(() => []),
    ),
  );
  const seen = new Set<string>();
  const links: CodeLink[] = [];
  for (const pr of perRoot.flat().sort((a, b) => b.number - a.number)) {
    // GitHub's search also finds near misses such as `T-420`.
    if (seen.has(pr.url) || !mentionsKey(pr.title, key)) continue;
    seen.add(pr.url);
    links.push({ kind: 'pullRequest', ...pr });
  }
  return links.slice(0, MAX_LINKS);
}
