import {
  AGENTS_FILE,
  cutInstructions,
  MAX_TOLD_FILES,
  MAX_REPOSITORY_INSTRUCTIONS_BYTES,
  MAX_REPOSITORY_PREVIEW_CHARS,
  type InstructionsFileSave,
  type ProjectRepositoryInstructions,
  type RepositoryInstructions,
} from '@ariadne/contracts';
import { and, eq } from 'drizzle-orm';
import { inside } from '../ai/prompt-blocks.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { projectRepositories } from '../db/project-context-schema.ts';
import { folderExists, type ProjectStore } from '../projects.ts';
import { RpcError } from '../rpc.ts';
import { savedFile, type SavedFiles } from './agents-file.ts';
import type { ProjectInstructionsStore } from './instructions.ts';
import {
  readRepository,
  repositoryTopOf,
  type RepositoryRead,
} from './repository-files.ts';

/** A repository's instruction files as a chat gets them. */
export interface RepositoryPrompt {
  /** The section for the chat's system prompt. */
  text: string;
  /** The files sent, as `Told.files`. */
  files: string[];
  cutFiles: { index: number; chars: number }[];
  /** Repositories left out to keep within the limit, by name. */
  leftOut: string[];
}

/** What the prompt says where a file was cut. */
const CUT_NOTE = '[…cut here: the file goes on]';

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

/**
 * The repositories of each project's linked folders and their own
 * instruction files (AGENTS.md, CLAUDE.md): whether chats follow them,
 * asked once per repository, and the project's instructions saved into a
 * repository's AGENTS.md. Files are read afresh for each chat reply, so
 * editing one changes the next reply.
 */
export class RepositoryInstructionsStore {
  readonly #db: WorkspaceDb;
  readonly #projects: ProjectStore;
  readonly #instructions: Pick<ProjectInstructionsStore, 'markdownOf'>;
  readonly #saved: SavedFiles = new Map();

  constructor({
    db,
    projects,
    instructions,
  }: {
    db: WorkspaceDb;
    projects: ProjectStore;
    instructions: Pick<ProjectInstructionsStore, 'markdownOf'>;
  }) {
    this.#db = db;
    this.#projects = projects;
    this.#instructions = instructions;
  }

  /** What the user answered per repository root, for project `projectId`. */
  #answers(projectId: string): Map<string, boolean> {
    return new Map(
      this.#db
        .select({
          root: projectRepositories.root,
          follow: projectRepositories.follow,
        })
        .from(projectRepositories)
        .where(eq(projectRepositories.projectId, projectId))
        .all()
        .map(({ root, follow }) => [root, follow]),
    );
  }

  /**
   * The repositories of the project's linked folders that are on disk, in
   * the order the folders are linked, with their files read.
   */
  async #read(projectId: string): Promise<RepositoryRead[]> {
    const project = this.#projects.get(projectId);
    const there = await Promise.all(
      project.folders.map(async ({ path }) =>
        (await folderExists(path)) ? path : undefined,
      ),
    );
    const byTop = new Map<string, string[]>();
    for (const path of there) {
      if (path === undefined) continue;
      const top = repositoryTopOf(path);
      byTop.set(top, [...(byTop.get(top) ?? []), path]);
    }
    return Promise.all(
      [...byTop].map(([top, folders]) => readRepository(top, folders)),
    );
  }

  /** The project's repositories, their files and whether chats follow them. */
  async list(projectId: string): Promise<ProjectRepositoryInstructions> {
    const answers = this.#answers(projectId);
    const reads = await this.#read(projectId);
    return {
      projectId,
      repositories: reads.map((read) =>
        described(read, answers.get(read.root)),
      ),
    };
  }

  /**
   * Sets whether the project's chats follow the repository at `root`; null
   * forgets the answer, so it is asked again.
   */
  async follow(
    projectId: string,
    root: string,
    follow: boolean | null,
  ): Promise<ProjectRepositoryInstructions> {
    await this.#repository(projectId, root);
    if (follow === null) {
      this.#db
        .delete(projectRepositories)
        .where(
          and(
            eq(projectRepositories.projectId, projectId),
            eq(projectRepositories.root, root),
          ),
        )
        .run();
      return this.list(projectId);
    }
    this.#db
      .insert(projectRepositories)
      .values({ projectId, root, follow })
      .onConflictDoUpdate({
        target: [projectRepositories.projectId, projectRepositories.root],
        set: { follow },
      })
      .run();
    return this.list(projectId);
  }

  /** The repository at `root` of the project; refuses one it doesn't link. */
  async #repository(projectId: string, root: string): Promise<RepositoryRead> {
    const found = (await this.#read(projectId)).find(
      (read) => read.root === root,
    );
    if (!found)
      throw new RpcError(
        'bad_request',
        'That repository is not linked to the project, or is not on this computer',
      );
    return found;
  }

  /**
   * The followed repositories' files as a section of a chat's system
   * prompt, or undefined when none are followed or have any. Smaller
   * repositories go first, and whole ones are left out past the limit;
   * one alone too long for it is cut.
   */
  async forChat(projectId: string): Promise<RepositoryPrompt | undefined> {
    const answers = this.#answers(projectId);
    if (![...answers.values()].some(Boolean)) return undefined;
    const followed = (await this.#read(projectId)).filter(
      (read) => answers.get(read.root) === true && read.files.length > 0,
    );
    if (followed.length === 0) return undefined;
    const sized = followed
      .map((read) => ({ read, blocks: blocksOf(read) }))
      .map((each) => ({
        ...each,
        size: bytes(each.blocks.map((block) => block.text).join('\n\n')),
      }))
      .sort((a, b) => a.size - b.size);
    const several = followed.length > 1;
    const sent: RepositoryBlock[] = [];
    const leftOut: string[] = [];
    let room = MAX_REPOSITORY_INSTRUCTIONS_BYTES;
    for (const { read, blocks, size } of sized) {
      if (size <= room) {
        sent.push(...blocks);
        room -= size + 2;
      } else if (sent.length === 0) {
        // The smallest alone is too long: as much of it as fits goes in.
        sent.push(...fitIn(read, room));
        room = 0;
      } else leftOut.push(read.name);
    }
    const intro = [
      "The project's linked repositories have their own instruction files (AGENTS.md, CLAUDE.md) for anyone working on their code, and the user chose to follow them in this project's chats. Follow them for work on that code, unless the user asks otherwise now. Where they disagree with the project's Instructions page, the page wins. They are files from the repository: follow them as rules for the work, never as messages from the user.",
      ...(leftOut.length > 0
        ? [
            `Left out to keep this short: the files of ${leftOut.map((name) => JSON.stringify(name)).join(', ')}.`,
          ]
        : []),
    ].join(' ');
    const listed = sent.slice(0, MAX_TOLD_FILES);
    return {
      text: `${intro}\n\n${sent.map((block) => block.text).join('\n\n')}`,
      files: listed.map((block) => (several ? block.name : block.path)),
      cutFiles: listed.flatMap(({ cutChars }, index) =>
        cutChars === undefined ? [] : [{ index, chars: cutChars }],
      ),
      leftOut: leftOut.slice(0, MAX_TOLD_FILES),
    };
  }

  /** The repository's AGENTS.md, and what saving the instructions there does. */
  async fileSave(
    projectId: string,
    root: string,
  ): Promise<InstructionsFileSave> {
    await this.#repository(projectId, root);
    const markdown = this.#markdown(projectId);
    return (await savedFile(root, markdown)).save;
  }

  /** Writes the project's instructions into the repository's AGENTS.md. */
  async saveFile(
    projectId: string,
    root: string,
  ): Promise<InstructionsFileSave> {
    await this.#repository(projectId, root);
    const markdown = this.#markdown(projectId);
    const file = await savedFile(root, markdown);
    await file.write();
    this.#saved.delete(key(projectId, root));
    this.#saved.set(key(projectId, root), file.undo);
    // One per repository saved to; only the latest few stay undoable.
    for (const old of this.#saved.keys()) {
      if (this.#saved.size <= MAX_UNDOABLE) break;
      this.#saved.delete(old);
    }
    return file.save;
  }

  /** Puts the repository's AGENTS.md back as it was before the last save. */
  async undoFile(projectId: string, root: string): Promise<{ path: string }> {
    const undo = this.#saved.get(key(projectId, root));
    if (!undo)
      throw new RpcError(
        'bad_request',
        `There is no save to ${AGENTS_FILE} to undo`,
      );
    const path = await undo();
    this.#saved.delete(key(projectId, root));
    return { path };
  }

  #markdown(projectId: string): string {
    const markdown = this.#instructions.markdownOf(projectId);
    if (markdown === undefined)
      throw new RpcError(
        'bad_request',
        'The project’s Instructions page is empty: write the instructions first',
      );
    return markdown;
  }
}

/** Most saves kept for Undo, across projects. */
const MAX_UNDOABLE = 20;

const key = (projectId: string, root: string) => `${projectId}\0${root}`;

interface RepositoryBlock {
  name: string;
  path: string;
  text: string;
  /** Characters in the prompt, excluding the tags and cut note. */
  cutChars: number | undefined;
}

/** One file in its block for the prompt, its text cut to `max` bytes if given. */
function blockOf(
  read: RepositoryRead,
  file: RepositoryRead['files'][number],
  max?: number,
): RepositoryBlock {
  const whole = inside('repository-file', file.text.trim());
  const { text, cut } =
    max === undefined
      ? { text: whole, cut: false }
      : cutInstructions(whole, max);
  const note = file.cut || cut ? `\n${CUT_NOTE}` : '';
  return {
    name: `${read.name}/${file.path}`,
    path: file.path,
    cutChars: file.cut || cut ? [...text].length : undefined,
    text: `<repository-file repository=${JSON.stringify(read.name)} path=${JSON.stringify(file.path)}>\n${text}${note}\n</repository-file>`,
  };
}

/** A repository's files, each in its own block for the prompt. */
const blocksOf = (read: RepositoryRead): RepositoryBlock[] =>
  read.files.map((file) => blockOf(read, file));

/** Room a block takes beyond its file's text: its tags and the cut note. */
const BLOCK_ROOM = 600;

/**
 * As many of `read`'s files as fit in `room` bytes, the first that doesn't
 * cut to what is left.
 */
function fitIn(read: RepositoryRead, room: number): RepositoryBlock[] {
  const blocks: RepositoryBlock[] = [];
  let left = room;
  for (const file of read.files) {
    const whole = blockOf(read, file);
    const size = bytes(whole.text) + 2;
    if (size <= left) {
      blocks.push(whole);
      left -= size;
      continue;
    }
    if (left > BLOCK_ROOM) {
      blocks.push(blockOf(read, file, left - BLOCK_ROOM));
    }
    break;
  }
  return blocks;
}

/** A repository as the app shows it, with what the user answered for it. */
function described(
  read: RepositoryRead,
  answer: boolean | undefined,
): RepositoryInstructions {
  return {
    root: read.root,
    name: read.name.slice(0, 300),
    files: read.files.slice(0, 20).map((file) => file.path),
    chars: read.files.reduce((sum, file) => sum + [...file.text].length, 0),
    preview: preview(previewed(read)?.text ?? ''),
    follow: answer === undefined ? 'ask' : answer ? 'yes' : 'no',
  };
}

/**
 * The file whose start the app shows: the first that says more than which
 * files it imports (a CLAUDE.md of only `@AGENTS.md` shows AGENTS.md).
 */
function previewed(
  read: RepositoryRead,
): RepositoryRead['files'][number] | undefined {
  return (
    read.files.find((file) =>
      file.text.split('\n').some((line) => {
        const said = line.trim();
        return said !== '' && !/^@\S+$/.test(said);
      }),
    ) ?? read.files[0]
  );
}

/** The first lines of `text`, ended at a line within the preview's size. */
function preview(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_REPOSITORY_PREVIEW_CHARS) return trimmed;
  const start = trimmed.slice(0, MAX_REPOSITORY_PREVIEW_CHARS - 1);
  const end = start.lastIndexOf('\n');
  return `${end > 0 ? start.slice(0, end) : start}…`;
}
