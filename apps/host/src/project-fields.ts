import { AiChoice, LabelColor, type ProjectFolder } from '@ariadne/contracts';
import type { projectFolders, projects } from './db/schema.ts';

/*
 * The pure rules of a project's stored fields: what an update changes, and
 * how stored columns read back. Apart from `projects.ts`, which holds the
 * store itself.
 */

type ProjectRow = typeof projects.$inferSelect;
type FolderRow = typeof projectFolders.$inferSelect;

const now = () => new Date().toISOString();

/** What `update` can change; fields left out stay as they are. */
export interface ProjectFields {
  name?: string | undefined;
  icon?: string | undefined;
  description?: string | undefined;
  color?: LabelColor | null | undefined;
  pinned?: boolean | undefined;
  ai?: AiChoice | null | undefined;
  /** An identity's id; null for the default one. */
  identityId?: string | null | undefined;
  /** Whether its Claude Code runs may go to the cloud. */
  cloudRuns?: boolean | undefined;
  /** Whether its Codex runs may go to the cloud. */
  codexCloudRuns?: boolean | undefined;
  /** True archives it, false restores it. */
  archived?: boolean | undefined;
}

/** The columns `fields` change, compared with the stored `before`. */
export function changedFields(
  before: ProjectRow,
  fields: ProjectFields,
): Partial<ProjectRow> {
  const set: Partial<ProjectRow> = {};
  for (const key of ['name', 'icon', 'description'] as const) {
    const value = fields[key]?.trim();
    if (value !== undefined && value !== before[key]) set[key] = value;
  }
  if (fields.color !== undefined && fields.color !== before.color)
    set.color = fields.color;
  for (const key of ['pinned', 'cloudRuns', 'codexCloudRuns'] as const) {
    const value = fields[key];
    if (value !== undefined && value !== before[key]) set[key] = value;
  }
  if (
    fields.identityId !== undefined &&
    fields.identityId !== before.identityId
  )
    set.identityId = fields.identityId;
  return {
    ...set,
    ...changedAi(before, fields.ai),
    ...changedArchive(before, fields.archived),
  };
}

/** The archive column `archived` changes: archived now, or back in use. */
function changedArchive(
  before: ProjectRow,
  archived: boolean | undefined,
): Partial<ProjectRow> {
  if (archived === undefined || archived === (before.archivedAt !== null))
    return {};
  return { archivedAt: archived ? now() : null };
}

/** The AI model columns `ai` changes; `null` clears them. */
function changedAi(
  before: ProjectRow,
  ai: AiChoice | null | undefined,
): Partial<ProjectRow> {
  if (ai === undefined) return {};
  const { provider = null, model = null } = ai ?? {};
  if (provider === before.aiProvider && model === before.aiModel) return {};
  return { aiProvider: provider, aiModel: model };
}

/** A stored tile colour, or null for one the app picks from the name. */
export function colorOf(stored: string | null): LabelColor | null {
  const parsed = LabelColor.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/**
 * A project's stored AI model, or null for none. A provider a later version
 * no longer knows counts as none rather than breaking the project list.
 */
export function aiChoiceOf(row: ProjectRow): AiChoice | null {
  const parsed = AiChoice.safeParse({
    provider: row.aiProvider,
    model: row.aiModel,
  });
  return parsed.success ? parsed.data : null;
}

/** Where Ariadne cloned a linked folder from, if it did (#1199). */
export function clonedOf(row: FolderRow): Pick<ProjectFolder, 'cloned'> {
  return row.clonedFrom === null
    ? {}
    : { cloned: { url: row.clonedFrom, defaultBranch: row.defaultBranch } };
}
