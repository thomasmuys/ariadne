import { assertRequiredChecks } from './aggregate.ts';

const value: unknown = JSON.parse(process.env['NEEDS_JSON'] ?? 'null');
assertRequiredChecks(value);
console.log(
  'All required jobs succeeded. This is CI evidence, not merge authorization.',
);
