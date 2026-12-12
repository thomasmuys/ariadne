import type { RpcMethodName } from '@ariadne/contracts';
import type { WorkingCopies } from './runs/working-copies.ts';
import type { HostContext, HostFeature } from './host-feature.ts';

type ProjectMethod = Exclude<
  Extract<RpcMethodName, `projects.${string}`>,
  | 'projects.activity'
  | 'projects.workspace'
  | 'projects.instructions'
  | 'projects.openInstructions'
  | 'projects.repositoryInstructions'
  | 'projects.followRepository'
  | 'projects.useRepositoryFileOnly'
  | 'projects.instructionsFile'
  | 'projects.saveInstructionsFile'
  | 'projects.undoInstructionsFile'
  | 'projects.memory'
  | 'projects.openMemory'
  | 'projects.useMyMemory'
  | 'projects.remember'
  | 'projects.runNotes'
  | 'projects.removeNote'
  | 'projects.editNote'
  | 'projects.memorySeen'
  | 'projects.sharedFolder'
  | 'projects.makeSharedFolder'
  | 'projects.setSharedFolder'
>;

/** Projects and their linked folders. */
export function projectFeature(
  { workspace: { projects }, clients }: HostContext,
  copies: WorkingCopies,
): HostFeature<ProjectMethod> {
  projects.onChange(({ origin }) =>
    clients.broadcast(
      { type: 'event', event: 'projects.changed', data: {} },
      (connection) => connection !== origin,
    ),
  );
  return {
    handlers: {
      'projects.list': () => projects.list(),
      'projects.create': ({ name, icon, folders }, connection) =>
        projects.create(name, icon, folders, connection),
      'projects.update': ({ id, ...fields }, connection) =>
        projects.update(id, fields, connection),
      'projects.move': ({ id, index }, connection) =>
        projects.move(id, index, connection),
      'projects.addFolder': ({ id, path }, connection) =>
        projects.addFolder(id, path, connection),
      'projects.removeFolder': ({ id, path }, connection) =>
        projects.removeFolder(id, path, connection),
      'projects.delete': async ({ id }, connection) => {
        await copies.removeProject(id);
        return { deleted: projects.delete(id, connection) };
      },
    },
  };
}
