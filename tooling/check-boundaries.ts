import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const roots = ['tooling', ...(existsSync('src') ? ['src'] : [])];
const result = spawnSync(
  process.execPath,
  [
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    '--config',
    'dependency-cruiser.config.cjs',
    ...roots,
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
