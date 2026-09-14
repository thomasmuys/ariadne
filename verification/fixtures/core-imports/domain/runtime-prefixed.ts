import { readFileSync } from 'node:fs';
export const readSettings = (path: string) => readFileSync(path, 'utf8');
