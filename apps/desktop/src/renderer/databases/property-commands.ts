import type { Command } from '../commands/registry.ts';
import type { PropertyBlock } from './property-block.ts';

/**
 * Commands on the property whose value has the block's tab stop (#934):
 * its menu at the name, the type or an armed Delete, a copy, and moves.
 */
export function propertyCommands(
  connected: () => boolean,
  block: PropertyBlock,
  scope = 'database',
): Command[] {
  const can = () => connected() && block.focused !== undefined;
  const keywords = ['database', 'property', 'field', 'column'];
  return [
    {
      id: `${scope}.renameProperty`,
      title: 'Rename property',
      keywords: [...keywords, 'name', 'menu'],
      enabled: can,
      run: () => block.openMenu('name'),
    },
    {
      id: `${scope}.changePropertyType`,
      title: 'Change property type',
      keywords: [...keywords, 'type', 'convert', 'retype'],
      enabled: can,
      run: () => block.openMenu('type'),
    },
    {
      id: `${scope}.duplicateProperty`,
      title: 'Duplicate property',
      keywords: [...keywords, 'copy'],
      enabled: can,
      run: () => block.duplicate(),
    },
    {
      id: `${scope}.movePropertyUp`,
      title: 'Move property up',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => block.move(-1),
    },
    {
      id: `${scope}.movePropertyDown`,
      title: 'Move property down',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => block.move(1),
    },
    {
      id: `${scope}.deleteProperty`,
      title: 'Delete property',
      keywords: [...keywords, 'remove'],
      enabled: can,
      run: () => block.openMenu('delete'),
    },
  ];
}
