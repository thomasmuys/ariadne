import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { coversOf } from './covers.ts';
import { rowVersion } from './row-versions.ts';

type DatabaseMethod = Extract<RpcMethodName, `databases.${string}`>;

/**
 * Databases' properties and row values (#933), changes to the properties
 * themselves (#934), rows' values in their history (#935) and views
 * (#997). Every change goes to every
 * client, the one that made it too: its windows share one connection.
 */
export function databaseFeature({
  db,
  clients,
  workspace,
}: HostContext): HostFeature<DatabaseMethod> {
  const { rows, properties: shapes, views, templates } = workspace.databases;
  const stop = workspace.databases.onChange(({ databaseId, rows }) =>
    clients.broadcast({
      type: 'event',
      event: 'databases.changed',
      data: { databaseId, rows },
    }),
  );
  const stopViews = workspace.databases.onViewsChange(({ databaseId, views }) =>
    clients.broadcast({
      type: 'event',
      event: 'databases.viewsChanged',
      data: { databaseId, views },
    }),
  );
  return {
    close: () => {
      stop();
      stopViews();
      return Promise.resolve();
    },
    handlers: {
      'databases.row': ({ id }) => rows.row(id),
      'databases.table': ({ id }) => workspace.databases.table(id),
      'databases.properties': ({ id }) => workspace.databases.propertiesOf(id),
      'databases.rows': ({ databaseId, ids }) =>
        workspace.databases.rowsOf(databaseId, ids),
      'databases.covers': ({ databaseId, ids }) =>
        coversOf(db, databaseId, ids),
      'databases.people': ({ search }) => workspace.databases.people(search),
      'databases.rowVersion': ({ id, versionId }) =>
        rowVersion(db, id, versionId),
      'databases.setValue': ({ rowId, propertyId, value }, connection) =>
        rows.setValue(rowId, propertyId, value, connection),
      'databases.setMany': (change, connection) =>
        rows.setMany(change, connection),
      'databases.undoSetMany': (undo, connection) => ({
        changed: rows.undoSetMany(undo, connection),
      }),
      'databases.duplicateRows': ({ databaseId, ids }, connection) => ({
        created: workspace.databases.duplicateRows(databaseId, ids, connection),
      }),
      'databases.trashRows': ({ databaseId, ids }, connection) => ({
        deleted: workspace.databases.trashRows(databaseId, ids, connection),
      }),
      'databases.restoreRows': ({ databaseId, ids }, connection) => ({
        restored: workspace.databases.restoreRows(databaseId, ids, connection),
      }),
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
      'databases.templates': ({ databaseId }) => templates.list(databaseId),
      'databases.newRow': ({ databaseId, template }, connection) =>
        templates.newRow(databaseId, template, connection),
      'databases.createTemplate': ({ databaseId, from }, connection) =>
        templates.create(databaseId, from, connection),
      'databases.setDefaultTemplate': ({ databaseId, id }) =>
        templates.setDefault(databaseId, id),
      'databases.duplicate': ({ id, withRows }, connection) =>
        workspace.databases.duplicate(id, withRows, connection),
      'databases.previewCsv': ({ text }) =>
        workspace.databases.previewCsv(text),
      'databases.importCsv': (input, connection) =>
        workspace.databases.importCsv(input, connection),
      'databases.exportCsv': (input) => workspace.databases.exportCsv(input),
      'databases.views': ({ databaseId }) => views.list(databaseId),
      'databases.createView': ({ databaseId, ...view }, connection) =>
        views.create(databaseId, view, connection),
      'databases.updateView': ({ id, ...change }, connection) =>
        views.update(id, change, connection),
      'databases.duplicateView': ({ id }, connection) =>
        views.duplicate(id, connection),
      'databases.moveView': ({ id, to }, connection) =>
        views.move(id, to, connection),
      'databases.deleteView': ({ id }, connection) =>
        views.delete(id, connection),
      'databases.restoreView': ({ snapshot }, connection) =>
        views.restore(snapshot, connection),
    },
  };
}
