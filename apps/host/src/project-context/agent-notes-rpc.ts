import type { AgentNote } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { findProject } from '../mcp-projects.ts';
import type { AgentRuns } from '../runs/runs.ts';
import { AgentNotes, NoteError } from './agent-notes.ts';
import type { AgentMemory, NoteAuthor } from './mcp.ts';

/**
 * Notes from agents (#1076): `remember` for agents over MCP, and Undo,
 * Edit and the new-note count for the app. Every window hears of each
 * note and of the Memory tile's new count; a run's timeline shows the
 * notes its agent saved.
 */
export function agentNoteFeature(
  {
    db,
    workspace: { pages, projects, projectMemory },
    clients,
  }: Pick<HostContext, 'db' | 'workspace' | 'clients'>,
  runs: Pick<AgentRuns, 'get' | 'remembered'>,
  { now = () => new Date() }: { now?: () => Date } = {},
): HostFeature<
  | 'projects.runNotes'
  | 'projects.removeNote'
  | 'projects.editNote'
  | 'projects.memorySeen'
> & { agentTools: { memory: AgentMemory } } {
  const notes = new AgentNotes({
    db,
    pages,
    projects,
    memory: projectMemory,
    now,
  });

  /** Tells every window about the note and the project's Memory tile. */
  const tell = (note: AgentNote): AgentNote => {
    clients.broadcast({ type: 'event', event: 'projects.note', data: note });
    clients.broadcast({
      type: 'event',
      event: 'projects.memory',
      data: projectMemory.read(note.projectId),
    });
    return note;
  };

  /** The project a note goes to, and the run it links to. */
  const placeOf = ({ runId, project }: NoteAuthor) => {
    if (runId === null)
      return {
        projectId: findProject(projects, project ?? '').id,
        run: undefined,
      };
    const run = runs.get(runId);
    if (run.projectId === null)
      throw new NoteError(
        'This run is in no project, so there is no project memory to add to.',
      );
    return { projectId: run.projectId, run };
  };

  const memory: AgentMemory = {
    remember(fact, author) {
      const { projectId, run } = placeOf(author);
      const note = notes.remember(
        projectId,
        fact,
        run && { id: run.id, title: run.title },
      );
      if (run) runs.remembered(run.id, note);
      return tell(note);
    },
  };

  return {
    handlers: {
      'projects.runNotes': ({ runId }) => notes.ofRun(runId),
      'projects.removeNote': ({ id }) => tell(notes.remove(id)),
      'projects.editNote': ({ id, text }) => tell(notes.edit(id, text)),
      'projects.memorySeen': ({ projectId }) => {
        projects.get(projectId);
        const data = projectMemory.seen(projectId, now().toISOString());
        clients.broadcast({ type: 'event', event: 'projects.memory', data });
        return data;
      },
    },
    agentTools: { memory },
  };
}
