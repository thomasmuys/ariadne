import type { ProjectSettingsGroup } from './group.ts';
import { aiGroup } from './parts/ai.ts';
import { archiveGroup } from './parts/archive.ts';
import { cloudGroup } from './parts/cloud.ts';
import { foldersGroup } from './parts/folders.ts';
import { lookGroup } from './parts/look.ts';
import { repositoryInstructionsGroup } from '../project-instructions/repository-group.ts';
import { memoryGroup } from '../project-memory/memory-group.ts';
import { sharedFilesGroup } from '../project-shared-files/shared-group.ts';

/**
 * The groups of Settings › Projects, in the order they show. A feature that
 * keeps settings per project (instructions, memory, shared files,
 * repositories) declares a `ProjectSettingsGroup` in its own module and
 * adds one line here, before Archive or delete, which stays last.
 */
export const PROJECT_SETTINGS_GROUPS: readonly ProjectSettingsGroup[] = [
  lookGroup,
  foldersGroup,
  repositoryInstructionsGroup,
  memoryGroup,
  sharedFilesGroup,
  aiGroup,
  cloudGroup,
  archiveGroup,
];
