import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { PropertyChangeStore } from './property-changes.ts';
import { RowPropertyStore, type DatabaseChange } from './properties.ts';

type DatabaseMethod = Extract<RpcMethodName, `databases.${string}`>;

/**
 * Databases' properties and row values (#933), and changes to the
 * properties themselves (#934). Every change goes to every
 * client, the one that made it too: its windows share one connection.
 */
export function databaseFeature({
  db,
  clients,
}: HostContext): HostFeature<DatabaseMethod> {
  const changed = ({ databaseId, rows }: DatabaseChange) =>
    clients.broadcast({
      type: 'event',
      event: 'databases.changed',
      data: { databaseId, rows },
    });
  const rows = new RowPropertyStore(db, changed);
  const shapes = new PropertyChangeStore(db, changed);
  return {
    handlers: {
      'databases.row': ({ id }) => rows.row(id),
      'databases.setValue': ({ rowId, propertyId, value }, connection) =>
        rows.setValue(rowId, propertyId, value, connection),
      'databases.addProperty': ({ databaseId, ...property }, connection) =>
        rows.addProperty(databaseId, property, connection),
      'databases.addChoice': ({ propertyId, name }, connection) =>
        rows.addChoice(propertyId, name, connection),
      'databases.changeProperty': ({ propertyId, ...change }, connection) =>
        shapes.change(propertyId, change, connection),
      'databases.previewRetype': ({ propertyId, type }) =>
        shapes.previewRetype(propertyId, type),
      'databases.duplicateProperty': ({ propertyId }, connection) =>
        shapes.duplicate(propertyId, connection),
      'databases.moveProperty': ({ propertyId, to }, connection) =>
        shapes.move(propertyId, to, connection),
      'databases.deleteProperty': ({ propertyId }, connection) =>
        shapes.delete(propertyId, connection),
      'databases.restoreProperty': ({ snapshot }, connection) =>
        shapes.restore(snapshot, connection),
    },
  };
}
