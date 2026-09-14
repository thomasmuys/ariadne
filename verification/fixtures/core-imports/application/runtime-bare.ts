import { readFileSync } from 'fs';
export const readSettings = (path: string) => readFileSync(path, 'utf8');
