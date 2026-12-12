import { DailyNotes } from './daily.ts';
import { AddedConnections } from './ai/added-connections.ts';
import { ArtifactStore } from './artifacts/store.ts';
import { CommentStore } from './comments.ts';
import { Databases } from './databases/databases.ts';
import type { WorkspaceDb } from './db/index.ts';
import type { Embedder } from './embeddings.ts';
import { FileStore } from './files/store.ts';
import { IdentityStore } from './identities/store.ts';
import { LinkPreviewer } from './links.ts';
import { Memory } from './memory.ts';
import { PageStore } from './pages.ts';
import { ProjectActivity } from './project-activity/store.ts';
import { ProjectInstructionsStore } from './project-context/instructions.ts';
import { ProjectMemoryStore } from './project-context/memory.ts';
import { RepositoryInstructionsStore } from './project-context/repositories.ts';
import { SharedFolders } from './project-context/shared-folder.ts';
import { ProjectStore } from './projects.ts';
import { SemanticIndex } from './semantic.ts';
import { TaskStore } from './tasks/store.ts';
import { TemplateService } from './templates.ts';
import { UsageStore } from './usage/store.ts';

/** The stores several features share; each feature builds its own others. */
export interface Workspace {
  pages: PageStore;
  /** Databases' properties and rows' values. */
  databases: Databases;
  tasks: TaskStore;
  comments: CommentStore;
  /** Search by meaning; undefined when the host has no model. */
  semantic: SemanticIndex | undefined;
  projects: ProjectStore;
  /** What happened in each project: pages changed, tasks finished, runs ended. */
  activity: ProjectActivity;
  /** The AI connections the user added, each with its own sign-in folder. */
  connections: AddedConnections;
  /** Who each project works as, which picks its connections and Git identity. */
  identities: IdentityStore;
  templates: TemplateService;
  daily: DailyNotes;
  files: FileStore;
  linkPreviewer: LinkPreviewer;
  /** What the AI keeps in mind about the user: the Memory page. */
  memory: Memory;
  /** How work is done in each project: its Instructions page. */
  instructions: ProjectInstructionsStore;
  /** What has been learned about each project: its Memory page. */
  projectMemory: ProjectMemoryStore;
  /** Each project's repositories and their own instruction files. */
  repositories: RepositoryInstructionsStore;
  /** Each project's shared folder, which the user and its runs read and write. */
  sharedFolders: SharedFolders;
  /** Small HTML pages the chat and agents make, which pages embed. */
  artifacts: ArtifactStore;
  /** The tokens agent runs and assistant answers spent. */
  usage: UsageStore;
}

export interface WorkspaceOptions {
  /** The folder the workspace file is in, where added connections keep their sign-in folders; none for one in memory. */
  dataFolder?: string | undefined;
  /** How long editing must pause before a page version is saved. */
  versionPauseMs?: number | undefined;
  /** Model for search by meaning; off when left out. */
  embedder?: Embedder | undefined;
  /** How long after a change search by meaning catches up. */
  semanticDelayMs?: number | undefined;
  /** How long after opening search by meaning loads its model and checks every item. */
  semanticStartMs?: number | undefined;
  /** The user's Documents folder, where new shared folders go; `~/Documents` when left out. */
  documentsFolder?: string | undefined;
}

/** Builds the shared stores over an open database. */
export function openWorkspace(
  db: WorkspaceDb,
  options: WorkspaceOptions,
): Workspace {
  const pages = new PageStore(
    db,
    options.versionPauseMs === undefined
      ? {}
      : { versionPauseMs: options.versionPauseMs },
  );
  const tasks = new TaskStore(db);
  const comments = new CommentStore(db);
  const semantic =
    options.embedder &&
    new SemanticIndex(db, options.embedder, {
      ...(options.semanticDelayMs === undefined
        ? {}
        : { delayMs: options.semanticDelayMs }),
      ...(options.semanticStartMs === undefined
        ? {}
        : { startMs: options.semanticStartMs }),
    });
  semantic?.follow(pages, tasks);
  const projects = new ProjectStore(db, pages, tasks);
  const files = new FileStore(db);
  const connections = new AddedConnections({
    db,
    dataFolder: options.dataFolder,
  });
  const instructions = new ProjectInstructionsStore({
    db,
    pages,
    tasks,
    projects,
  });
  const templates = new TemplateService(db, pages, tasks);
  const memory = new Memory({ db, pages, tasks });
  return {
    pages,
    databases: new Databases(db, pages, tasks),
    tasks,
    comments,
    semantic,
    projects,
    activity: new ProjectActivity(db),
    connections,
    identities: new IdentityStore({ db, connections }),
    templates,
    daily: new DailyNotes(db, pages, tasks, templates),
    files,
    linkPreviewer: new LinkPreviewer({ db, files }),
    memory,
    instructions,
    projectMemory: new ProjectMemoryStore({
      db,
      pages,
      tasks,
      projects,
      memory,
    }),
    repositories: new RepositoryInstructionsStore({
      db,
      projects,
      instructions,
    }),
    sharedFolders: new SharedFolders({
      db,
      projects,
      documentsFolder: options.documentsFolder,
      dataFolder: options.dataFolder,
    }),
    artifacts: new ArtifactStore(db),
    usage: new UsageStore(db),
  };
}
