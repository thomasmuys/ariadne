import type { CodeLink, CodeLinkSource } from '@ariadne/contracts';
import {
  commitsMatching,
  type LoggedCommit,
  originUrl,
  repositoryOf,
} from './git.ts';
import { type FoundPullRequest, pullRequestsTitled } from './github.ts';
import type { ProjectStore } from './projects.ts';
import type { TaskStore } from './tasks/store.ts';

/** Most commits or pull requests asked of each repository. */
const PER_REPOSITORY = 20;
/** Most links of each kind shown on a task. */
const MAX_LINKS = 30;
/** Longest remote address read; anything longer is not a GitHub one. */
const MAX_REMOTE_CHARS = 500;

/**
 * A Git extended regular expression that finds `key` (`T-42`) as a whole
 * handle: not inside `ST-42` or `T-420`. Git and JavaScript read it alike.
 * The key is `T-` and digits (checked in `forTask`), so it needs no escaping.
 */
function keyPattern(key: string): string {
  return `(^|[^A-Za-z0-9_-])${key}($|[^0-9])`;
}

/** Whether `text` mentions `key` as a whole handle, as `keyPattern` finds it. */
export function mentionsKey(text: string, key: string): boolean {
  return new RegExp(keyPattern(key)).test(text);
}

/**
 * The GitHub repository (`owner/name`) an `origin` remote points at, over
 * SSH or HTTPS, or undefined for any other host.
 */
export function githubRepositoryOf(remote: string): string | undefined {
  if (remote.length > MAX_REMOTE_CHARS) return undefined;
  const match =
    /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/|https:\/\/(?:[^@/\s]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      remote.trim(),
    );
  const [, owner, name] = match ?? [];
  if (!owner || !name || /^\.+$/.test(owner) || /^\.+$/.test(name))
    return undefined;
  return `${owner}/${name}`;
}

export interface CodeLinksOptions {
  tasks: Pick<TaskStore, 'get'>;
  projects: Pick<ProjectStore, 'get' | 'list'>;
}

/** A repository a linked folder is in, and where it is on GitHub. */
interface Repository {
  root: string;
  /** `owner/name`, when its `origin` is on GitHub. */
  github: string | undefined;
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
  /**
   * The last read queued on each repository. Reads of one repository take
   * turns, so clicking through tasks never runs many history scans at once.
   */
  #turns = new Map<string, Promise<unknown>>();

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

  /**
   * The linked folders to look in: the project's. Keys are the same in
   * every project, so a task outside any project looks in all of them.
   */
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
    const repositories = await repositoriesOf(folders);
    const each = <T>(read: (repository: Repository) => Promise<T[]>) =>
      Promise.all(
        repositories.map((repository) =>
          this.#inTurn(repository.root, () => read(repository)),
        ),
      ).then((lists) => lists.flat());
    return source === 'commits'
      ? newestCommits(await each((r) => commitsIn(r, key)))
      : newestPullRequests(await each((r) => pullRequestsIn(r, key)), key);
  }

  /** Runs `read` once the reads queued before it on `root` are done. */
  #inTurn<T>(root: string, read: () => Promise<T>): Promise<T> {
    const before = this.#turns.get(root) ?? Promise.resolve();
    const mine = before.then(read, read);
    const settled = mine.catch(() => undefined);
    this.#turns.set(root, settled);
    void settled.then(() => {
      if (this.#turns.get(root) === settled) this.#turns.delete(root);
    });
    return mine;
  }
}

/** The repositories the folders are in, each once. */
async function repositoriesOf(
  folders: readonly string[],
): Promise<Repository[]> {
  const found = await Promise.all(
    folders.map((folder) =>
      // Without Git there is no history to read; the task shows no links.
      repositoryOf(folder).catch(() => undefined),
    ),
  );
  const roots = [
    ...new Set(found.flatMap((repo) => (repo ? [repo.root] : []))),
  ];
  return Promise.all(
    roots.map(async (root) => {
      const remote = await originUrl(root);
      return { root, github: remote ? githubRepositoryOf(remote) : undefined };
    }),
  );
}

type CommitLink = Extract<CodeLink, { kind: 'commit' }>;
type PullRequestLink = Extract<CodeLink, { kind: 'pullRequest' }>;

async function commitsIn(
  { root, github }: Repository,
  key: string,
): Promise<CommitLink[]> {
  // A repository Git cannot read (broken, locked, too slow) shows nothing.
  const commits = await commitsMatching(
    root,
    keyPattern(key),
    PER_REPOSITORY,
  ).catch((): LoggedCommit[] => []);
  return commits.map((commit) => ({
    kind: 'commit',
    sha: commit.sha,
    title: commit.subject,
    author: commit.author,
    at: commit.at,
    url: github ? `https://github.com/${github}/commit/${commit.sha}` : null,
  }));
}

async function pullRequestsIn(
  { root, github }: Repository,
  key: string,
): Promise<PullRequestLink[]> {
  if (!github) return [];
  // Without `gh`, signed out or offline: no pull requests, as without GitHub.
  const found = await pullRequestsTitled(
    root,
    github,
    key,
    PER_REPOSITORY,
  ).catch((): FoundPullRequest[] => []);
  return found.map((pr) => ({ kind: 'pullRequest', ...pr }));
}

/** Items whose `id` was not seen before, in order. */
function once<T>(items: readonly T[], id: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(id(item)) && !!seen.add(id(item)));
}

/**
 * Commits newest first, each once (two clones of one repository hold the
 * same commits), at most `MAX_LINKS`.
 */
function newestCommits(links: CommitLink[]): CommitLink[] {
  // ISO 8601 times in UTC sort as text.
  const sorted = [...links].sort((a, b) => b.at.localeCompare(a.at));
  return once(sorted, (link) => link.sha).slice(0, MAX_LINKS);
}

/**
 * Pull requests newest first, each once, at most `MAX_LINKS`. GitHub's
 * search also finds near misses such as `T-420`, so titles are checked.
 */
function newestPullRequests(
  links: PullRequestLink[],
  key: string,
): PullRequestLink[] {
  const sorted = links
    .filter((link) => mentionsKey(link.title, key))
    .sort((a, b) => b.number - a.number);
  return once(sorted, (link) => link.url).slice(0, MAX_LINKS);
}
