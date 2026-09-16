import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { runBackgroundSmoke } from './background-acceptance.ts';
const evidence = await mkdtemp(resolve(tmpdir(), 'AriadneBackgroundSmoke-'));
await runBackgroundSmoke(
  resolve('node_modules/electron/dist/electron.exe'),
  resolve('dist/desktop/main.cjs'),
  evidence,
);
