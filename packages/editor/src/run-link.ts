import { RUN_LINK_NODE, RunId } from '@ariadne/contracts';
import { linkChipNode } from './link-chip.ts';

/**
 * A link to an agent run, shown as a chip with the run's title, such as
 * the one after a note an agent saved to project memory (#1076). `title`
 * keeps the title the run had when linked.
 */
export const RunLink = linkChipNode({
  name: RUN_LINK_NODE,
  idAttribute: 'runId',
  dataAttribute: 'run-link',
  className: 'page-link run-link',
  valid: (id): id is string => RunId.safeParse(id).success,
  goneText: 'Deleted run',
  goneTitle: 'This run was deleted',
  openTitle: 'Open run',
  kindLabel: 'agent run',
});
