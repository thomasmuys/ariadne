import { assertNoControlChanges, changedPaths } from './control-changes.ts';

const base = process.env['BASE_SHA'] ?? '';
const head = process.env['HEAD_SHA'] ?? '';
assertNoControlChanges(changedPaths(base, head));
console.log('No control-system changes relative to accepted base.');
