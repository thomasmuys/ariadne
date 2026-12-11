import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { RowPropertyStore } from './properties.ts';

type DatabaseMethod = Extract<RpcMethodName, `databases.${string}`>;

/**
 * Databases' properties and row values (#933). Every change goes to every
 * client, the one that made it too: its windows share one connection.
 */
export function databaseFeature({
  db,
  clients,
}: HostContext): HostFeature<DatabaseMethod> {
  const rows = new RowPropertyStore(db, ({ databaseId, rows }) =>
    clients.broadcast({
      type: 'event',
      event: 'databases.changed',
      data: { databaseId, rows },
    }),
  );
  return {
    handlers: {
      'databases.row': ({ id }) => rows.row(id),
      'databases.setValue': ({ rowId, propertyId, value }, connection) =>
        rows.setValue(rowId, propertyId, value, connection),
      'databases.addProperty': ({ databaseId, ...property }, connection) =>
        rows.addProperty(databaseId, property, connection),
      'databases.addChoice': ({ propertyId, name }, connection) =>
        rows.addChoice(propertyId, name, connection),
    },
  };
}
